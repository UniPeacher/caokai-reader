import {
  clearBookCache,
  getBookBlob,
  getBookToc,
  getCachedChapter,
  putBookToc,
  putCachedChapter,
} from '../db'
import type { BookTocCache, CachedChapter, SpineItem, TocEntry } from '../types'
import {
  applyTocToSpine,
  parseContainerXml,
  parseNavToc,
  parseNcxToc,
  parseOpf,
} from './parse'
import { dirOf } from './paths'
import { sanitizeChapterHtml } from './sanitize'
import { callWorker, closeWorkerBook } from './workerTransport'

const MAX_CHAPTER_CACHE = 32
const MAX_TOC_CACHE = 16

const openingBooks = new Map<string, Promise<string>>()
const tocMemoryCache = new Map<string, BookTocCache>()
const chapterMemoryCache = new Map<string, CachedChapter>()
const inflightChapters = new Map<string, Promise<CachedChapter>>()
const sessions = new Map<string, AbortController>()
const prefetchJobs = new Map<string, () => void>()
const loadingStructures = new Map<string, Promise<BookTocCache>>()
function bookSignal(bookId: string): AbortSignal {
  let session = sessions.get(bookId)
  if (!session) {
    session = new AbortController()
    sessions.set(bookId, session)
  }
  return session.signal
}

function checkOpen(signal: AbortSignal) {
  // Safari versions with AbortController may lack AbortSignal.throwIfAborted.
  if (signal.aborted) throw new DOMException('Book closed', 'AbortError')
}

function chapterPrefix(bookId: string): string {
  return `${bookId}\0`
}

function chapterKey(bookId: string, spineIndex: number): string {
  return chapterPrefix(bookId) + spineIndex
}

function touchChapterCache(key: string, chapter: CachedChapter): void {
  if (chapterMemoryCache.has(key)) {
    chapterMemoryCache.delete(key)
  }
  chapterMemoryCache.set(key, chapter)
  while (chapterMemoryCache.size > MAX_CHAPTER_CACHE) {
    const oldest = chapterMemoryCache.keys().next().value
    if (oldest !== undefined) chapterMemoryCache.delete(oldest)
    else break
  }
}

async function openBookInWorker(
  bookId: string,
  signal: AbortSignal,
  providedBlob?: Blob,
): Promise<string> {
  checkOpen(signal)
  const inflight = openingBooks.get(bookId)
  if (inflight) return inflight

  const task = (async () => {
    const blob = providedBlob ?? (await getBookBlob(bookId))
    checkOpen(signal)
    if (!blob) throw new Error('书籍文件不存在，请重新导入')
    const res = await callWorker<{ containerXml: string }>({
      type: 'openBook',
      bookId,
      blob,
    })
    checkOpen(signal)
    return res.containerXml
  })().finally(() => {
    if (openingBooks.get(bookId) === task) openingBooks.delete(bookId)
  })

  openingBooks.set(bookId, task)
  return task
}

async function withAutoReopen<T>(
  bookId: string,
  fn: () => Promise<T>,
  signal: AbortSignal,
  requestSignal?: AbortSignal,
): Promise<T> {
  checkOpen(signal)
  try {
    return await fn()
  } catch (err) {
    if (!signal.aborted && !requestSignal?.aborted && err instanceof Error && err.message === 'BOOK_NOT_OPEN') {
      await openBookInWorker(bookId, signal)
      return fn()
    }
    throw err
  }
}

async function readBookText(bookId: string, path: string, signal: AbortSignal): Promise<string> {
  return withAutoReopen(bookId, () => callWorker<string>({ type: 'getFileText', bookId, path }), signal)
}

function readContainer(bookId: string, signal: AbortSignal) {
  return openBookInWorker(bookId, signal)
}

async function extractStructureFromOpenBook(
  bookId: string,
  containerXml: string,
  signal: AbortSignal,
): Promise<{
  title: string
  author: string
  spine: SpineItem[]
  toc: TocEntry[]
  coverItem?: { href: string; mediaType: string }
}> {
  const opfPath = parseContainerXml(containerXml)
  const opfDir = dirOf(opfPath)
  const opfXml = await readBookText(bookId, opfPath, signal)
  checkOpen(signal)
  const opf = parseOpf(opfXml, opfDir)

  let toc: TocEntry[] = []
  const { navItem, ncxItem } = opf
  if (navItem) {
    try {
      const navHtml = await readBookText(bookId, navItem.href, signal)
      toc = parseNavToc(navHtml, dirOf(navItem.href), opf.spineIndexByHref)
    } catch {
      toc = []
    }
  }
  if (!toc.length && ncxItem) {
    try {
      const ncxXml = await readBookText(bookId, ncxItem.href, signal)
      toc = parseNcxToc(ncxXml, dirOf(ncxItem.href), opf.spineIndexByHref)
    } catch {
      toc = []
    }
  }

  checkOpen(signal)
  applyTocToSpine(opf.spine, toc)

  return {
    title: opf.title,
    author: opf.author,
    spine: opf.spine,
    toc,
    coverItem: opf.coverItem,
  }
}

/**
 * 在 Worker 中解压并解析一本 EPUB（主线程不阻塞），用于导入或冷启动回退构建目录缓存。
 */
export async function parseBookFromBlob(
  bookId: string,
  blob: Blob,
): Promise<{ title: string; author: string; cover?: Blob; structure: BookTocCache }> {
  const signal = bookSignal(bookId)
  const containerXml = await openBookInWorker(bookId, signal, blob)
  const parsed = await extractStructureFromOpenBook(bookId, containerXml, signal)

  let cover: Blob | undefined
  const { coverItem } = parsed
  if (coverItem) {
    try {
      const coverData = await withAutoReopen(bookId, () =>
        callWorker<{ buffer: ArrayBuffer; mime: string } | null>({
          type: 'getFileBlob',
          bookId,
          path: coverItem.href,
          mime: coverItem.mediaType,
        }),
        signal,
      )
      if (coverData) {
        cover = new Blob([coverData.buffer], { type: coverData.mime })
      }
    } catch {
      cover = undefined
    }
  }

  checkOpen(signal)
  return {
    title: parsed.title,
    author: parsed.author,
    cover,
    structure: toStructure(bookId, parsed),
  }
}

/**
 * 快速获取书籍目录与章节列表：优先读内存和 IDB `bookToc`（~1ms，无需解压 ZIP）。
 */
function toStructure(bookId: string, parsed: { spine: SpineItem[]; toc: TocEntry[] }) {
  return {
    bookId,
    spineLength: parsed.spine.length,
    spineTitles: parsed.spine.map((item) => item.title ?? ''),
    spineHrefs: parsed.spine.map((item) => item.href),
    toc: parsed.toc,
  }
}

function cacheStructure(structure: BookTocCache): void {
  tocMemoryCache.delete(structure.bookId)
  tocMemoryCache.set(structure.bookId, structure)
  while (tocMemoryCache.size > MAX_TOC_CACHE) {
    const oldest = tocMemoryCache.keys().next().value
    if (oldest !== undefined) tocMemoryCache.delete(oldest)
    else break
  }
}

export async function getBookStructure(bookId: string): Promise<BookTocCache> {
  const mem = tocMemoryCache.get(bookId)
  if (mem) {
    cacheStructure(mem)
    return mem
  }

  const inflight = loadingStructures.get(bookId)
  if (inflight) return inflight

  const signal = bookSignal(bookId)
  const task = (async () => {
    const cached = await getBookToc(bookId)
    checkOpen(signal)
    if (cached) {
      cacheStructure(cached)
      return cached
    }


    const parsed = await extractStructureFromOpenBook(bookId, await readContainer(bookId, signal), signal)
    const fresh = toStructure(bookId, parsed)
    await putBookToc(fresh, signal)
    checkOpen(signal)
    cacheStructure(fresh)
    return fresh
  })().finally(() => {
    if (loadingStructures.get(bookId) === task) loadingStructures.delete(bookId)
  })

  loadingStructures.set(bookId, task)
  return task
}

async function ensureSpineHrefs(
  bookId: string,
  structure: BookTocCache,
  signal: AbortSignal,
): Promise<string[]> {
  if (structure.spineHrefs && structure.spineHrefs.length === structure.spineLength) {
    return structure.spineHrefs
  }
  const parsed = await extractStructureFromOpenBook(bookId, await readContainer(bookId, signal), signal)
  checkOpen(signal)
  const updated: BookTocCache = {
    ...toStructure(bookId, parsed),
    toc: parsed.toc.length ? parsed.toc : structure.toc,
  }
  cacheStructure(updated)
  void putBookToc(updated, signal).catch(() => undefined)
  return updated.spineHrefs!
}

/**
 * 极速章节加载：
 * 1. 内存 LRU（0ms）
 * 2. 本地书读 IndexedDB `chapterCache`（~2ms，免解压）
 */
export async function loadChapterFast(
  bookId: string,
  spineIndex: number,
): Promise<CachedChapter> {
  const key = chapterKey(bookId, spineIndex)
  const mem = chapterMemoryCache.get(key)
  if (mem) {
    touchChapterCache(key, mem)
    return mem
  }

  const inflight = inflightChapters.get(key)
  if (inflight) return inflight

  const signal = bookSignal(bookId)
  const task = (async () => {
    const idbHit = await getCachedChapter(bookId, spineIndex)
    checkOpen(signal)
    if (idbHit) {
      touchChapterCache(key, idbHit)
      return idbHit
    }

    const structure = await getBookStructure(bookId)
    checkOpen(signal)
    if (spineIndex < 0 || spineIndex >= structure.spineLength) {
      throw new Error(`章节索引越界：${spineIndex}`)
    }

    const hrefs = await ensureSpineHrefs(bookId, structure, signal)
    const href = hrefs[spineIndex]
    if (!href) throw new Error(`章节路径缺失：${spineIndex}`)

    const xhtml = await readBookText(bookId, href, signal)
    checkOpen(signal)
    const sanitized = sanitizeChapterHtml(xhtml, dirOf(href))
    const chapter: CachedChapter = {
      key: `${bookId}:${spineIndex}`,
      bookId,
      spineIndex,
      title: structure.spineTitles[spineIndex] || `第 ${spineIndex + 1} 章`,
      html: sanitized.html,
      paraCount: sanitized.paraCount,
      updatedAt: Date.now(),
    }
    touchChapterCache(key, chapter)
    void putCachedChapter(chapter, signal).catch(() => undefined)
    return chapter
  })().finally(() => {
    if (inflightChapters.get(key) === task) inflightChapters.delete(key)
  })

  inflightChapters.set(key, task)
  return task
}

/**
 * 后台空闲预取相邻章节：
 * - 本地书保留 Worker 预取。
 */
export function prefetchChapter(bookId: string, spineIndex: number): void {
  prefetchJobs.get(bookId)?.()
  const signal = bookSignal(bookId)
  let superseded = false
  const run = async () => {
    try {
      if (superseded || signal.aborted) return
      const structure = await getBookStructure(bookId)
      if (superseded || signal.aborted) return
      const { spineLength } = structure


      for (const index of [spineIndex + 1, spineIndex - 1]) {
        if (superseded || signal.aborted) return
        if (index >= 0 && index < spineLength && !chapterMemoryCache.has(chapterKey(bookId, index))) {
          await loadChapterFast(bookId, index)
        }
      }
    } catch {
      // A foreground request can retry this chapter.
    } finally {
      if (prefetchJobs.get(bookId) === cancel) prefetchJobs.delete(bookId)
    }
  }
  const idle = typeof window.requestIdleCallback === 'function'
  const timer = idle
    ? window.requestIdleCallback(() => void run(), { timeout: 800 })
    : window.setTimeout(() => void run(), 120)
  const cancel = () => {
    superseded = true
    if (idle) window.cancelIdleCallback(timer)
    else window.clearTimeout(timer)
  }
  prefetchJobs.set(bookId, cancel)
}

export async function readChapterImage(
  bookId: string,
  zipPath: string,
  signal: AbortSignal,
): Promise<Blob | null> {
  const session = bookSignal(bookId)
  const res = await withAutoReopen(bookId, () => {
    if (signal.aborted) return Promise.resolve(null)
    return callWorker<{ buffer: ArrayBuffer; mime: string } | null>({
      type: 'getFileBlob',
      bookId,
      path: zipPath,
    })
  }, session, signal)
  return res && !session.aborted && !signal.aborted ? new Blob([res.buffer], { type: res.mime }) : null
}

/** Release active requests and local ZIP worker when leaving a book; retain hot memory caches for instant reopen. */
export function closeBook(bookId: string): void {
  sessions.get(bookId)?.abort()
  sessions.delete(bookId)
  prefetchJobs.get(bookId)?.()
  prefetchJobs.delete(bookId)
  openingBooks.delete(bookId)
  loadingStructures.delete(bookId)
  const prefix = chapterPrefix(bookId)
  for (const key of inflightChapters.keys()) {
    if (key.startsWith(prefix)) inflightChapters.delete(key)
  }
  closeWorkerBook(bookId)
}

export function forgetBook(bookId: string): void {
  closeBook(bookId)
  void clearBookCache(bookId).catch(() => undefined)
  tocMemoryCache.delete(bookId)
  const prefix = chapterPrefix(bookId)
  for (const key of chapterMemoryCache.keys()) {
    if (key.startsWith(prefix)) chapterMemoryCache.delete(key)
  }
}
