import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type {
  BookMeta,
  BookRecord,
  BookTocCache,
  CachedChapter,
  CollectionEntry,
  Settings,
} from './types'

export const DEFAULT_SETTINGS: Settings = {
  fontSize: 20,
  lineHeight: 1.9,
  theme: 'auto',
  compareMode: 'toggle',
  writingMode: 'horizontal',
  keepScreenOn: false,
  immersiveMode: true,
  cursiveSource: 'builtin-hczp',
}

interface ContrastDB extends DBSchema {
  books: { key: string; value: BookMeta }
  bookBlobs: { key: string; value: Blob }
  bookCovers: { key: string; value: Blob }
  bookToc: { key: string; value: BookTocCache }
  chapterCache: {
    key: string
    value: CachedChapter
    indexes: { 'by-book': string }
  }
  // 'app' -> Settings, 'preloaded' -> string[], 'customFontBlob' -> Blob
  settings: { key: string; value: Settings | string[] | Blob }
  collection: {
    key: [string, string]
    value: CollectionEntry
    indexes: { 'by-created': number }
  }
}

const LS_PROG_PREFIX = 'cr_prog_'

interface LocalProgress {
  lastSpine?: number
  lastScrollRatio?: number
  lastReadAt?: number
}

function readLocalProgress(bookId: string): LocalProgress | null {
  try {
    const raw = localStorage.getItem(LS_PROG_PREFIX + bookId)
    if (!raw) return null
    const parsed = JSON.parse(raw) as LocalProgress
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

function writeLocalProgress(bookId: string, prog: LocalProgress): void {
  try {
    localStorage.setItem(LS_PROG_PREFIX + bookId, JSON.stringify(prog))
  } catch {
    /* 忽略隐私模式或配额限制 */
  }
}

function removeLocalProgress(bookId: string): void {
  try {
    localStorage.removeItem(LS_PROG_PREFIX + bookId)
  } catch {
    /* ignore */
  }
}

function mergeLocalProgress(meta: BookMeta): BookMeta {
  const local = readLocalProgress(meta.id)
  if (!local) return meta
  if ((local.lastReadAt ?? 0) > (meta.lastReadAt ?? 0)) {
    return {
      ...meta,
      lastSpine: local.lastSpine ?? meta.lastSpine,
      lastScrollRatio: local.lastScrollRatio ?? meta.lastScrollRatio,
      lastReadAt: local.lastReadAt,
    }
  }
  return meta
}

let dbPromise: Promise<IDBPDatabase<ContrastDB>> | null = null

function getDb() {
  if (!dbPromise) {
    dbPromise = openDB<ContrastDB>('contrast-reader', 2, {
      async upgrade(db, oldVersion, _newVersion, tx) {
        if (oldVersion < 1) {
          db.createObjectStore('books', { keyPath: 'id' })
          db.createObjectStore('settings')
          const col = db.createObjectStore('collection', { keyPath: ['char', 'bookId'] })
          col.createIndex('by-created', 'createdAt')
        }
        if (oldVersion < 2) {
          if (!db.objectStoreNames.contains('bookBlobs')) {
            db.createObjectStore('bookBlobs')
          }
          if (!db.objectStoreNames.contains('bookCovers')) {
            db.createObjectStore('bookCovers')
          }
          if (!db.objectStoreNames.contains('bookToc')) {
            db.createObjectStore('bookToc', { keyPath: 'bookId' })
          }
          if (!db.objectStoreNames.contains('chapterCache')) {
            const cc = db.createObjectStore('chapterCache', { keyPath: 'key' })
            cc.createIndex('by-book', 'bookId')
          }

          // 无损迁移 v1 books（含内嵌 epub/cover Blob）-> v2 轻量 BookMeta + 分离存储
          if (oldVersion >= 1) {
            const booksStore = tx.objectStore('books')
            const blobsStore = tx.objectStore('bookBlobs')
            const coversStore = tx.objectStore('bookCovers')
            let cursor = await booksStore.openCursor()
            while (cursor) {
              const val = cursor.value as unknown as BookRecord
              const id = val.id
              if (val.epub instanceof Blob) {
                await blobsStore.put(val.epub, id)
              }
              if (val.cover instanceof Blob) {
                await coversStore.put(val.cover, id)
              }
              const meta: BookMeta = {
                id,
                title: val.title ?? '未知书名',
                author: val.author ?? '',
                spineCount: val.spineCount ?? 0,
                byteSize: val.epub instanceof Blob ? val.epub.size : val.byteSize,
                hasCover: val.cover instanceof Blob ? true : Boolean(val.hasCover),
                addedAt: val.addedAt ?? Date.now(),
                lastSpine: val.lastSpine,
                lastScrollRatio: val.lastScrollRatio,
                lastReadAt: val.lastReadAt,
              }
              await cursor.update(meta)
              cursor = await cursor.continue()
            }

            // 迁移 v1 设置中的 customFontBlob -> settings/'customFontBlob'
            const settingsStore = tx.objectStore('settings')
            const appSettings = await settingsStore.get('app')
            if (
              appSettings &&
              typeof appSettings === 'object' &&
              !Array.isArray(appSettings) &&
              !(appSettings instanceof Blob)
            ) {
              const s = appSettings as Settings
              if (s.customFontBlob instanceof Blob) {
                await settingsStore.put(s.customFontBlob, 'customFontBlob')
                const { customFontBlob: _dropped, ...rest } = s
                await settingsStore.put({ ...rest, hasCustomFont: true }, 'app')
              }
            }
          }
        }
      },
    })
  }
  return dbPromise
}

// ---------- 书籍（元数据与大文件分离） ----------

export async function listBooks(): Promise<BookMeta[]> {
  const db = await getDb()
  const all = await db.getAll('books')
  return all
    .map(mergeLocalProgress)
    .sort((a, b) => Math.max(b.lastReadAt ?? 0, b.addedAt) - Math.max(a.lastReadAt ?? 0, a.addedAt))
}

export async function getBookMeta(id: string): Promise<BookMeta | undefined> {
  const db = await getDb()
  const meta = await db.get('books', id)
  return meta ? mergeLocalProgress(meta) : undefined
}

export async function getBookBlob(id: string): Promise<Blob | undefined> {
  const db = await getDb()
  return db.get('bookBlobs', id)
}

export async function listLocalBookIds(): Promise<string[]> {
  const db = await getDb()
  return db.getAllKeys('bookBlobs')
}

export async function clearBookCache(bookId: string): Promise<void> {
  const db = await getDb()
  const tx = db.transaction(['bookToc', 'chapterCache'], 'readwrite')
  const chapters = tx.objectStore('chapterCache')
  const keys = await chapters.index('by-book').getAllKeys(bookId)
  await Promise.all([
    tx.objectStore('bookToc').delete(bookId),
    ...keys.map((key) => chapters.delete(key)),
    tx.done,
  ])
}

export function withLocalProgress(meta: BookMeta): BookMeta {
  return mergeLocalProgress(meta)
}

export async function getBookCover(id: string): Promise<Blob | undefined> {
  const db = await getDb()
  return db.get('bookCovers', id)
}

export async function putBookFull(
  meta: BookMeta,
  epub: Blob,
  toc: BookTocCache,
  cover?: Blob,
): Promise<void> {
  const db = await getDb()
  const cleanMeta: BookMeta = {
    id: meta.id,
    title: meta.title,
    author: meta.author,
    spineCount: meta.spineCount,
    byteSize: meta.byteSize ?? epub.size,
    hasCover: Boolean(cover) || Boolean(meta.hasCover),
    coverUrl: meta.coverUrl,
    addedAt: meta.addedAt,
    lastSpine: meta.lastSpine,
    lastScrollRatio: meta.lastScrollRatio,
    lastReadAt: meta.lastReadAt,
  }
  const tx = db.transaction(['books', 'bookBlobs', 'bookCovers', 'bookToc'], 'readwrite')
  const ops: Promise<unknown>[] = [
    tx.objectStore('books').put(cleanMeta),
    tx.objectStore('bookBlobs').put(epub, cleanMeta.id),
    tx.objectStore('bookToc').put(toc),
  ]
  if (cover) {
    ops.push(tx.objectStore('bookCovers').put(cover, cleanMeta.id))
  } else {
    ops.push(tx.objectStore('bookCovers').delete(cleanMeta.id))
  }
  await Promise.all([...ops, tx.done])
}

export async function patchBookProgress(
  id: string,
  patch: { lastSpine?: number; lastScrollRatio?: number; lastReadAt?: number },
): Promise<void> {
  const now = patch.lastReadAt ?? Date.now()
  const prevLocal = readLocalProgress(id)
  writeLocalProgress(id, {
    lastSpine: patch.lastSpine ?? prevLocal?.lastSpine,
    lastScrollRatio: patch.lastScrollRatio ?? prevLocal?.lastScrollRatio,
    lastReadAt: now,
  })

  const db = await getDb()
  const tx = db.transaction('books', 'readwrite')
  const store = tx.objectStore('books')
  const existing = await store.get(id)
  if (existing) {
    await store.put({
      ...existing,
      lastSpine: patch.lastSpine ?? existing.lastSpine,
      lastScrollRatio: patch.lastScrollRatio ?? existing.lastScrollRatio,
      lastReadAt: now,
    })
  }
  await tx.done
}

export async function deleteBook(id: string): Promise<void> {
  removeLocalProgress(id)
  const db = await getDb()
  const tx = db.transaction(
    ['books', 'bookBlobs', 'bookCovers', 'bookToc', 'chapterCache', 'collection'],
    'readwrite',
  )
  const chapterStore = tx.objectStore('chapterCache')
  const chapterKeys = await chapterStore.index('by-book').getAllKeys(id)
  const colStore = tx.objectStore('collection')
  const allCols = await colStore.getAll()

  await Promise.all([
    tx.objectStore('books').delete(id),
    tx.objectStore('bookBlobs').delete(id),
    tx.objectStore('bookCovers').delete(id),
    tx.objectStore('bookToc').delete(id),
    ...chapterKeys.map((k) => chapterStore.delete(k)),
    ...allCols.filter((e) => e.bookId === id).map((e) => colStore.delete([e.char, e.bookId])),
    tx.done,
  ])
}

// ---------- 目录与章节缓存 ----------

export async function getBookToc(bookId: string): Promise<BookTocCache | undefined> {
  const db = await getDb()
  return db.get('bookToc', bookId)
}

export async function putBookToc(cache: BookTocCache, signal: AbortSignal): Promise<void> {
  const db = await getDb()
  if (!signal.aborted) await db.put('bookToc', cache)
}

export async function getCachedChapter(
  bookId: string,
  spineIndex: number,
): Promise<CachedChapter | undefined> {
  const db = await getDb()
  return db.get('chapterCache', `${bookId}:${spineIndex}`)
}

export async function putCachedChapter(ch: CachedChapter, signal: AbortSignal): Promise<void> {
  const db = await getDb()
  if (!signal.aborted) await db.put('chapterCache', ch)
}

export async function putCachedChaptersBatch(
  chapters: CachedChapter[],
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted || chapters.length === 0) return
  const db = await getDb()
  if (signal?.aborted) return
  const tx = db.transaction('chapterCache', 'readwrite')
  const store = tx.objectStore('chapterCache')
  await Promise.all([
    ...chapters.map((chapter) => store.put(chapter)),
    tx.done,
  ])
}

export async function clearAllChapterCache(): Promise<void> {
  await (await getDb()).clear('chapterCache')
}

// ---------- 设置与自定义字体 ----------

const LS_SETTINGS_KEY = 'cr_settings_v1'

function writeSettingsSnapshot(settings: Settings): void {
  try {
    const { customFontBlob: _omit, ...clean } = settings
    localStorage.setItem(LS_SETTINGS_KEY, JSON.stringify(clean))
  } catch {
    /* ignore */
  }
}

export function getSettingsSync(): Settings {
  try {
    const raw = localStorage.getItem(LS_SETTINGS_KEY)
    if (!raw) return { ...DEFAULT_SETTINGS }
    const parsed = JSON.parse(raw) as Partial<Settings>
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...DEFAULT_SETTINGS }
    }
    return { ...DEFAULT_SETTINGS, ...parsed }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

export async function getSettings(): Promise<Settings> {
  try {
    const db = await getDb()
    const raw = await db.get('settings', 'app')
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw instanceof Blob) {
      return { ...DEFAULT_SETTINGS }
    }
    const { customFontBlob: _omit, ...rest } = raw as Settings
    const merged = { ...DEFAULT_SETTINGS, ...rest }
    writeSettingsSnapshot(merged)
    return merged
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

export async function saveSettings(settings: Settings): Promise<void> {
  writeSettingsSnapshot(settings)
  const db = await getDb()
  const { customFontBlob: _omit, ...clean } = settings
  await db.put('settings', clean, 'app')
}

export async function getCustomFontBlob(): Promise<Blob | undefined> {
  try {
    const db = await getDb()
    const val = await db.get('settings', 'customFontBlob')
    return val instanceof Blob ? val : undefined
  } catch {
    return undefined
  }
}

export async function saveCustomFontBlob(blob: Blob | undefined): Promise<void> {
  const db = await getDb()
  if (blob) {
    await db.put('settings', blob, 'customFontBlob')
  } else {
    await db.delete('settings', 'customFontBlob')
  }
}

// ---------- 预装书籍标记 ----------

export async function getPreloadedDone(): Promise<string[]> {
  try {
    const db = await getDb()
    const val = await db.get('settings', 'preloaded')
    return Array.isArray(val) ? val : []
  } catch {
    return []
  }
}

export async function setPreloadedDone(files: string[]): Promise<void> {
  const db = await getDb()
  await db.put('settings', files, 'preloaded')
}

// ---------- 生字本 ----------

export async function listCollection(): Promise<CollectionEntry[]> {
  const db = await getDb()
  const all = await db.getAllFromIndex('collection', 'by-created')
  return all.reverse()
}

export async function hasCollection(char: string, bookId: string): Promise<boolean> {
  const db = await getDb()
  const hit = await db.getKey('collection', [char, bookId])
  return hit !== undefined
}

export async function addCollection(entry: CollectionEntry): Promise<void> {
  const db = await getDb()
  await db.put('collection', entry)
}

export async function removeCollection(char: string, bookId: string): Promise<void> {
  const db = await getDb()
  await db.delete('collection', [char, bookId])
}
