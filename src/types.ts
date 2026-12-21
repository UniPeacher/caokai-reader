export type CompareMode = 'toggle' | 'compare'
export type ThemeMode = 'auto' | 'light' | 'sepia' | 'jade' | 'dark'
export type WritingMode = 'horizontal' | 'vertical'

export type CursiveSource =
  | 'builtin-jf'
  | 'builtin-yb'
  | 'builtin-sgt'
  | 'builtin-zdf'
  | 'builtin-hczp'
  | 'builtin-bzfh'
  | 'builtin-swm'
  | 'builtin-sgc'
  | 'builtin-yrz'
  | 'system'
  | 'custom'

export interface Settings {
  /** 正文字号 px */
  fontSize: number
  /** 正文行距 */
  lineHeight: number
  theme: ThemeMode
  /** 对照模式：toggle=点按段落切换楷书/草书；compare=段落下方显示楷书对照 */
  compareMode: CompareMode
  /** 排版方向：horizontal=横排；vertical=竖排 */
  writingMode?: WritingMode
  /** 沉浸阅读模式：滚动/点按自动收起工具栏 */
  keepScreenOn?: boolean
  immersiveMode?: boolean
  /** 草书来源：内置字体（简繁类/繁体类）/ 跟随系统 / 自定义上传 */
  cursiveSource: CursiveSource
  /** 是否已上传自定义字体（避免在轻量设置对象中携带 Blob） */
  hasCustomFont?: boolean
  /** v1 兼容保留字段；v2 中实际存储在 IndexedDB settings/'customFontBlob' */
  customFontBlob?: Blob
}

export interface BookMeta {
  id: string
  title: string
  author: string
  spineCount: number
  byteSize?: number
  hasCover?: boolean
  coverUrl?: string
  addedAt: number
  lastSpine?: number
  lastScrollRatio?: number
  lastReadAt?: number
}

export interface BookRecord extends BookMeta {
  cover?: Blob
  epub: Blob
}

export interface CatalogBook {
  id: string
  slug: string
  file: string
  title: string
  author: string
  spineCount: number
  byteSize: number
  cover?: string
  excerpt?: string
}

export interface SpineItem {
  /** 内容文档在 zip 内的完整路径（已归一化） */
  href: string
  title?: string
}

export interface TocEntry {
  title: string
  spineIndex: number
  /** 页内锚点 ID（来自 href#fragment） */
  fragment?: string
  /** 目录嵌套层级（0=顶层，1=二级，2=三级） */
  level?: number
}

export interface CachedChapter {
  /** `${bookId}:${spineIndex}` */
  key: string
  bookId: string
  spineIndex: number
  title: string
  /** 已清洗且图片改写为 data-epub-src 懒加载属性的 HTML */
  html: string
  paraCount?: number
  updatedAt: number
}

export interface BookTocCache {
  bookId: string
  spineLength: number
  spineTitles: string[]
  spineHrefs?: string[]
  toc: TocEntry[]
  version?: string
  updatedAt?: number
}

export interface CollectionEntry {
  char: string
  bookId: string
  bookTitle: string
  spineIndex: number
  paraIndex: number
  /** 段落内的码位（code point）偏移 */
  charOffset: number
  chapterTitle?: string
  createdAt: number
}

export interface JumpTarget {
  spineIndex: number
  paraIndex?: number
  charOffset?: number
  highlight?: boolean
}
