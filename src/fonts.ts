import wenkaiCssUrl from 'lxgw-wenkai-webfont/lxgwwenkai-regular.css?url'

/**
 * 内置草书字体注册、分片 CSS 加载与字形覆盖率（0ms 二分查找）元数据。
 */

export interface FontDef {
  key: string
  slug: string
  family: string
  file: string
  label: string
  group: 'simplified' | 'traditional'
}

export interface FontMetaInfo {
  family?: string
  glyphCount?: number
  opticalScale?: number
  /** 已排序的闭区间 Unicode 码位范围 [start, end]（旧版元数据格式） */
  ranges?: [number, number][]
  /** 紧凑版 base36 增量区间：startDelta 或 startDelta-len，以逗号分隔 */
  r?: string
}

const BASE = import.meta.env.BASE_URL

export const BUILTIN_FONTS: FontDef[] = [
  { key: 'builtin-jf', slug: 'jf', family: 'CaoShuJF', file: 'caoshu-jf.ttf', label: '简入繁出', group: 'simplified' },
  { key: 'builtin-zdf', slug: 'zdf', family: 'CaoShuZDF', file: 'caoshu-zdf.ttf', label: '周东芬草书', group: 'simplified' },
  { key: 'builtin-hczp', slug: 'hczp', family: 'CaoShuHCZP', file: 'caoshu-hczp.ttf', label: '汉呈张平草书', group: 'simplified' },
  { key: 'builtin-bzfh', slug: 'bzfh', family: 'CaoShuBZFH', file: 'caoshu-bzfh.ttf', label: '标准草书符号', group: 'simplified' },
  { key: 'builtin-swm', slug: 'swm', family: 'CaoShuSWM', file: 'caoshu-swm.ttf', label: '汉仪孙万民草书', group: 'simplified' },
  { key: 'builtin-sgc', slug: 'sgc', family: 'CaoShuSGC', file: 'caoshu-sgc.ttf', label: '孙过庭草书', group: 'simplified' },
  { key: 'builtin-yrz', slug: 'yrz', family: 'CaoShuYRZ', file: 'caoshu-yrz.ttf', label: '于右任标准草书', group: 'simplified' },
  { key: 'builtin-yb', slug: 'yb', family: 'CaoShuYB', file: 'caoshu-yb.ttf', label: '原版', group: 'traditional' },
  { key: 'builtin-sgt', slug: 'sgt', family: 'CaoShuSGT', file: 'caoshu-sgt.ttf', label: '孙过庭书谱', group: 'traditional' },
]

/** 简繁组字体（放大对比时使用） */
export const SIMPLIFIED_FONTS = BUILTIN_FONTS.filter((f) => f.group === 'simplified')

/** 放大视图对照用的篆书字体（独立于草书分组） */
export const ZHUAN_FONT = {
  slug: 'zhuan',
  family: 'YiShanBeiZhuan',
  file: 'zhuan-yishanbei.ttf',
  label: '峄山碑篆体',
  // 该字体 descent 声明虚报（-1.6% 但实际字形到 -30.8%），用 override 纠正，避免字形整体偏下
  ascentOverride: '84%',
  descentOverride: '31%',
}

export function fontUrl(file: string): string {
  return `${BASE}fonts/${file}`
}

/**
 * 9 套内置草书分片的目录版本：
 * - v2 = 写入真实 vhea/vmtx 竖排度量与墨量归一化轮廓的分片；
 * - sgc 单独使用 v3（在 v2 基础上剔除了源字体 512 个“普”字黑框占位 cmap，让缺字回退霞鹜文楷）。
 * 篆书 zhuan、previews.css 与字形覆盖率元数据仍在 fonts/subsets/ 下。
 */
const CURSIVE_SUBSET_DIR = 'fonts/subsets-v2'
const LEGACY_SUBSET_DIR = 'fonts/subsets'
const SUBSET_DIR_OVERRIDES: Record<string, string> = {
  sgc: 'fonts/subsets-v3',
}

function fontSubsetDir(slug: string): string {
  if (SUBSET_DIR_OVERRIDES[slug]) return SUBSET_DIR_OVERRIDES[slug]
  return BUILTIN_FONTS.some((f) => f.slug === slug) ? CURSIVE_SUBSET_DIR : LEGACY_SUBSET_DIR
}

/** 已注册的字体族（用于兼容回退 FontFace 注册） */
const registeredFonts = new Set<string>()
/** 已加载的 CSS 样式表（按缓存键去重） */
const loadedCss = new Set<string>()
const inflightCss = new Map<string, Promise<void>>()

export async function ensureFont(
  family: string,
  url: string,
  descriptors?: FontFaceDescriptors,
): Promise<void> {
  if (registeredFonts.has(family)) return
  const face = new FontFace(family, `url(${url})`, descriptors)
  await face.load()
  document.fonts.add(face)
  registeredFonts.add(family)
}

function injectCssOnce(cacheKey: string, href: string, onFallback?: () => Promise<void>): Promise<void> {
  if (loadedCss.has(cacheKey)) return Promise.resolve()
  const existing = inflightCss.get(cacheKey)
  if (existing) return existing

  const promise = new Promise<void>((resolve) => {
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = href
    const finish = () => {
      loadedCss.add(cacheKey)
      inflightCss.delete(cacheKey)
      resolve()
    }
    link.onload = finish
    link.onerror = () => {
      link.remove()
      if (onFallback) {
        void onFallback()
          .catch(() => undefined)
          .finally(finish)
      } else {
        inflightCss.delete(cacheKey)
        resolve()
      }
    }
    document.head.appendChild(link)
  })
  inflightCss.set(cacheKey, promise)
  return promise
}

/** 文楷 CSS 与字体分片按需加载，不阻塞书架或阅读器首帧。 */
export function ensureWenKaiFont(): Promise<void> {
  return injectCssOnce('wenkai', wenkaiCssUrl)
}

async function fallbackRawFontBySlug(slug: string): Promise<void> {
  if (slug === ZHUAN_FONT.slug) {
    await ensureFont(ZHUAN_FONT.family, fontUrl(ZHUAN_FONT.file), {
      ascentOverride: ZHUAN_FONT.ascentOverride,
      descentOverride: ZHUAN_FONT.descentOverride,
    })
    return
  }
  const def = BUILTIN_FONTS.find((f) => f.slug === slug)
  if (def) {
    await ensureFont(def.family, fontUrl(def.file))
  }
}

/** 按 slug 加载按 unicode-range 分片的 WOFF2 CSS（幂等，失败时回退到原始 TTF） */
export function ensureFontBySlug(slug: string): Promise<void> {
  return injectCssOnce(
    `slug:${slug}`,
    `${BASE}${fontSubsetDir(slug)}/${slug}/font.css`,
    () => fallbackRawFontBySlug(slug),
  )
}

const warmedFontSlugs = new Set<string>()

/** 空闲时静默预热指定字体的样式表与最高频字形分片（p00 标点 + p01/p02 前500高频字） */
export function warmCoreFontSlices(slug: string): void {
  if (warmedFontSlugs.has(slug)) return
  warmedFontSlugs.add(slug)
  void ensureFontBySlug(slug)
  for (const slice of ['p00.woff2', 'p01.woff2', 'p02.woff2']) {
    const link = document.createElement('link')
    link.rel = 'preload'
    link.as = 'font'
    link.type = 'font/woff2'
    link.crossOrigin = 'anonymous'
    link.href = `${BASE}${fontSubsetDir(slug)}/${slug}/${slice}`
    document.head.appendChild(link)
  }
}

/** 加载字体选择器所需的极轻量预览字体 CSS */
export function ensurePreviewFonts(): Promise<void> {
  return injectCssOnce('previews', `${BASE}${LEGACY_SUBSET_DIR}/previews.css`)
}

/** 加载篆书对照字体 */
export function ensureZhuanFont(): Promise<void> {
  return ensureFontBySlug(ZHUAN_FONT.slug)
}

/** 批量注册一组内置字体（幂等，单个失败不影响其他） */
export async function ensureBuiltinFonts(fonts: FontDef[]): Promise<void> {
  await Promise.all(
    fonts.map((f) =>
      ensureFontBySlug(f.slug).catch((e) => console.error('字体加载失败', f.label, e)),
    ),
  )
}

// ---------- 字形覆盖率元数据与 0ms 查询 ----------

/** 一个 unicode-range 分片及其已解码、排序的闭区间码位范围。 */
export interface DecodedChunk {
  name: string
  ranges: [number, number][]
  min: number
  max: number
  unicodeRange?: string
}

let fontMetaCache: Record<string, FontMetaInfo> | null = null
let fontMetaPromise: Promise<Record<string, FontMetaInfo>> | null = null
let fontChunkIndexCache: Record<string, [string, string][]> | null = null
let fontChunkIndexPromise: Promise<Record<string, [string, string][]>> | null = null
const decodedMetaRanges = new Map<string, [number, number][] | null>()
const decodedChunks = new Map<string, DecodedChunk[]>()
const loadedChunks = new Set<string>()
const inflightChunks = new Map<string, Promise<boolean>>()

function decodeCompactRanges(encoded: string): [number, number][] | null {
  if (!encoded) return []
  const ranges: [number, number][] = []
  let previousStart = 0
  for (const part of encoded.split(',')) {
    const [startPart, lengthPart] = part.split('-')
    const startDelta = Number.parseInt(startPart, 36)
    const length = lengthPart === undefined ? 1 : Number.parseInt(lengthPart, 36)
    if (!Number.isFinite(startDelta) || !Number.isFinite(length) || length < 1) return null
    const start = previousStart + startDelta
    const end = start + length - 1
    ranges.push([start, end])
    previousStart = start
  }
  return ranges
}

/** 首次查询时懒加载紧凑分片索引；失败时允许后续重试，不阻塞正文渲染。 */
export function loadFontChunkIndex(): Promise<Record<string, [string, string][]>> {
  if (fontChunkIndexCache) return Promise.resolve(fontChunkIndexCache)
  if (fontChunkIndexPromise) return fontChunkIndexPromise
  fontChunkIndexPromise = import('./data/font-chunk-index')
    .then(({ FONT_CHUNK_INDEX }) => {
      fontChunkIndexCache = FONT_CHUNK_INDEX
      return FONT_CHUNK_INDEX
    })
    .catch((err) => {
      console.warn('[fonts] 加载 font-chunk-index 失败', err)
      fontChunkIndexPromise = null
      return {}
    })
  return fontChunkIndexPromise
}

export function isFontChunkIndexLoaded(): boolean {
  return fontChunkIndexCache !== null
}

function getDecodedChunks(slug: string): DecodedChunk[] | undefined {
  if (!fontChunkIndexCache) return undefined
  const entries = fontChunkIndexCache[slug]
  if (!entries) return undefined
  let chunks = decodedChunks.get(slug)
  if (!chunks) {
    chunks = entries.map(([name, encoded]): DecodedChunk => {
      const ranges = decodeCompactRanges(encoded) ?? []
      return {
        name,
        ranges,
        min: ranges.length ? ranges[0][0] : Infinity,
        max: ranges.length ? ranges[ranges.length - 1][1] : -Infinity,
      }
    })
    decodedChunks.set(slug, chunks)
  }
  return chunks
}

/**
 * 索引未加载或 slug 不存在时返回 undefined；已确认无字形时返回 null。
 * 命中时先做 min/max 预检，再对单个分片的区间做二分查找。
 */
export function findFontChunk(slug: string, char: string): DecodedChunk | null | undefined {
  const chunks = getDecodedChunks(slug)
  if (!chunks) return undefined
  const cp = char.codePointAt(0)
  if (cp === undefined) return null
  for (const chunk of chunks) {
    if (cp < chunk.min || cp > chunk.max) continue
    let lo = 0
    let hi = chunk.ranges.length - 1
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1
      const [start, end] = chunk.ranges[mid]
      if (cp < start) hi = mid - 1
      else if (cp > end) lo = mid + 1
      else return chunk
    }
  }
  return null
}

function getFontMetaBySlug(slug: string): { family: string; descriptors?: FontFaceDescriptors } {
  if (slug === ZHUAN_FONT.slug) {
    return {
      family: ZHUAN_FONT.family,
      descriptors: {
        ascentOverride: ZHUAN_FONT.ascentOverride,
        descentOverride: ZHUAN_FONT.descentOverride,
      },
    }
  }
  const def = BUILTIN_FONTS.find((font) => font.slug === slug)
  return { family: def?.family ?? slug }
}

function buildUnicodeRangeString(ranges: [number, number][]): string {
  return ranges.map(([start, end]) => (
    start === end ? `U+${start.toString(16).toUpperCase()}` : `U+${start.toString(16).toUpperCase()}-${end.toString(16).toUpperCase()}`
  )).join(', ')
}

/** 直接注册单个 WOFF2 分片，完全不需要请求 font.css。 */
export function ensureFontChunkLoaded(slug: string, chunk: DecodedChunk): Promise<boolean> {
  const key = `${slug}:${chunk.name}`
  if (loadedChunks.has(key)) return Promise.resolve(true)
  const inflight = inflightChunks.get(key)
  if (inflight) return inflight

  const { family, descriptors } = getFontMetaBySlug(slug)
  const unicodeRange = chunk.unicodeRange ??= buildUnicodeRangeString(chunk.ranges)
  const promise = (async () => {
    try {
      const face = new FontFace(
        family,
        `url("${BASE}${fontSubsetDir(slug)}/${slug}/${chunk.name}.woff2") format("woff2")`,
        { style: 'normal', weight: '400', display: 'swap', unicodeRange, ...descriptors },
      )
      await face.load()
      document.fonts.add(face)
      loadedChunks.add(key)
      return true
    } catch (err) {
      console.warn(`[fonts] 分片加载失败 ${key}`, err)
      return false
    } finally {
      inflightChunks.delete(key)
    }
  })()
  inflightChunks.set(key, promise)
  return promise
}

/** 精确按字符拉取草书/篆书分片；未收录字符不会产生任何网络请求。 */
export async function ensureCharFontLoaded(slug: string, char: string): Promise<boolean> {
  if (!char) return false
  const { family } = getFontMetaBySlug(slug)
  if (loadedCss.has(`slug:${slug}`)) {
    if (fontSupportsChar(slug, char) === false) return false
    if (typeof document.fonts?.load !== 'function') return false
    await document.fonts.load(`48px "${family}"`, char)
    return true
  }

  await loadFontChunkIndex()
  const chunk = findFontChunk(slug, char)
  if (chunk === null) return false
  if (chunk) return ensureFontChunkLoaded(slug, chunk)

  // 仅索引不可用时回退到旧路径（整份 CSS / TTF）。
  await ensureFontBySlug(slug)
  if (typeof document.fonts?.load !== 'function') return false
  await document.fonts.load(`48px "${family}"`, char)
  return true
}

/** 同步判断当前字形是否无需再下载（已注册、已覆盖，或确认不支持）。 */
export function isCharFontReadySync(slug: string, char: string): boolean {
  if (!char) return true
  if (fontChunkIndexCache) {
    const chunk = findFontChunk(slug, char)
    if (chunk === null) return true
    if (chunk && loadedChunks.has(`${slug}:${chunk.name}`)) return true
  }
  const { family } = getFontMetaBySlug(slug)
  if (loadedCss.has(`slug:${slug}`) && typeof document.fonts?.check === 'function') {
    if (fontSupportsChar(slug, char) === false) return true
    if (document.fonts.check(`48px "${family}"`, char)) return true
  }
  return false
}

export function isWenKaiCharReadySync(char: string): boolean {
  return loadedCss.has('wenkai')
    && typeof document.fonts?.check === 'function'
    && document.fonts.check('48px "LXGW WenKai"', char)
}

export async function ensureWenKaiCharLoaded(char: string): Promise<boolean> {
  if (!char || typeof document.fonts?.load !== 'function') return false
  await ensureWenKaiFont()
  await document.fonts.load('48px "LXGW WenKai"', char)
  return true
}

/** 并行预热七种简入繁出草书的当前字形；已就绪或已排除者不重复请求。 */
export async function preloadCompareFontsForChar(char: string, excludeSlug?: string): Promise<void> {
  if (!char) return
  await Promise.all(SIMPLIFIED_FONTS.map(({ slug }) => {
    if (slug === excludeSlug && isCharFontReadySync(slug, char)) return Promise.resolve()
    return ensureCharFontLoaded(slug, char).catch(() => false)
  }))
}

export function isFontMetaLoaded(): boolean {
  return fontMetaCache !== null || fontChunkIndexCache !== null
}

let zoomWarmed = false

function scheduleIdle(callback: () => void, timeoutMs: number): void {
  const idleWindow = window as typeof window & {
    requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => number
    cancelIdleCallback?: (handle: number) => void
  }
  if (typeof idleWindow.requestIdleCallback === 'function') {
    idleWindow.requestIdleCallback(callback, { timeout: timeoutMs })
  } else {
    window.setTimeout(callback, 1200)
  }
}

/** 空闲期静默加载索引并预热篆书 p01；省流/慢网下只预热篆书。 */
export function warmZoomResources(): void {
  if (zoomWarmed) return
  zoomWarmed = true
  void (async () => {
    const index = await loadFontChunkIndex()
    const zhuanP01 = index[ZHUAN_FONT.slug]?.find(([name]) => name === 'p01')
    if (!zhuanP01) return
    const chunk = getDecodedChunks(ZHUAN_FONT.slug)?.find((item) => item.name === 'p01')
    if (chunk) await ensureFontChunkLoaded(ZHUAN_FONT.slug, chunk)

    const connection = (navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string }
    }).connection
    const slowNetwork = connection?.saveData
      || connection?.effectiveType === '2g'
      || connection?.effectiveType === 'slow-2g'
    if (slowNetwork) return

    // 串行、让出主线程：绝不在章节渲染的关键路径上抢带宽。
    for (const font of SIMPLIFIED_FONTS) {
      await new Promise<void>((resolve) => {
        scheduleIdle(() => {
          const target = getDecodedChunks(font.slug)?.find((item) => item.name === 'p01')
          if (target) void ensureFontChunkLoaded(font.slug, target).finally(() => resolve())
          else resolve()
        }, 1200)
      })
    }
  })().catch(() => undefined)
}

/** 长按预览阶段：篆书/文楷优先，60ms 后七种草书并行抢跑。 */
export function preloadCharGlyphs(char: string, traditionalChar?: string): void {
  warmZoomResources()
  if (!char) return
  void ensureCharFontLoaded(ZHUAN_FONT.slug, char).catch(() => false)
  if (traditionalChar) void ensureWenKaiCharLoaded(traditionalChar).catch(() => false)
  // 给 HTTP/2 留出优先级窗口，避免对比字体抢占篆书与楷书的首批字节。
  window.setTimeout(() => {
    void preloadCompareFontsForChar(char).catch(() => undefined)
  }, 60)
}

export async function loadFontMeta(): Promise<Record<string, FontMetaInfo>> {
  if (fontMetaCache) return fontMetaCache
  if (fontMetaPromise) return fontMetaPromise

  const readMeta = async (name: string) => {
    const response = await fetch(BASE + LEGACY_SUBSET_DIR + '/' + name)
    if (!response.ok) throw new Error('缺少字体元数据')
    return await response.json() as Record<string, FontMetaInfo>
  }
  fontMetaPromise = readMeta('font-meta.v2.json')
    .catch(() => readMeta('font-meta.json'))
    .catch(() => ({} as Record<string, FontMetaInfo>))
    .then(data => (fontMetaCache = data))

  return fontMetaPromise
}

/**
 * O(log N) 二分查找判断某字体是否收录该字符（< 0.01ms）。
 * 优先使用分片索引；索引未就绪时沿用旧版 font-meta 缓存。
 */
export function fontSupportsChar(slug: string, char: string): boolean | null {
  if (fontChunkIndexCache) {
    const chunk = findFontChunk(slug, char)
    if (chunk !== undefined) return chunk !== null
  }
  if (!fontMetaCache) return null
  const info = fontMetaCache[slug]
  if (!info) return null
  const cp = char.codePointAt(0)
  if (cp === undefined) return false

  let ranges = info.ranges
  if (!Array.isArray(ranges) && typeof info.r === 'string') {
    if (!decodedMetaRanges.has(slug)) {
      decodedMetaRanges.set(slug, decodeCompactRanges(info.r))
    }
    ranges = decodedMetaRanges.get(slug) ?? undefined
  }
  if (!Array.isArray(ranges)) return null

  let lo = 0
  let hi = ranges.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1
    const [start, end] = ranges[mid]
    if (cp < start) hi = mid - 1
    else if (cp > end) lo = mid + 1
    else return true
  }
  return false
}

/** 预计算的字体光学缩放系数（与 font-meta.json 一致，首帧 0ms 即可生效，无需等待元数据加载）。
 *  v2 分片已把草书轮廓按 1em 字格归一到接近文楷的墨量，因此 9 套内置草书统一保持 1.0，
 *  与楷书共用同一个 --reader-cell，草楷网格严格锁定；不再把 sgc 等字形缩到 0.88。 */
const BUILTIN_OPTICAL_SCALES: Record<string, number> = {
  jf: 1,
  zdf: 1,
  hczp: 1,
  bzfh: 1,
  swm: 1,
  sgc: 1,
  yrz: 1,
  yb: 1,
  sgt: 1,
  zhuan: 0.88,
}

export function getFontOpticalScale(slug: string): number {
  return fontMetaCache?.[slug]?.opticalScale ?? BUILTIN_OPTICAL_SCALES[slug] ?? 1
}

/** 加载用户上传的自定义草书字体，并在替换前清理旧 FontFace 防止内存泄漏 */
export async function loadCustomFont(blob: Blob): Promise<void> {
  for (const existing of Array.from(document.fonts)) {
    if (existing.family === 'CustomCursive') {
      document.fonts.delete(existing)
    }
  }
  const buf = await blob.arrayBuffer()
  const face = new FontFace('CustomCursive', buf)
  await face.load()
  document.fonts.add(face)
}
