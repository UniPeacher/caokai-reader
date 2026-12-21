import type { CatalogBook } from './types'

const BASE = import.meta.env.BASE_URL
const LS_CATALOG_KEY = 'caokai_catalog_v1'

let catalogCache: CatalogBook[] | null = null
let catalogPromise: Promise<CatalogBook[]> | null = null

function readCatalogSnapshot(): CatalogBook[] | null {
  try {
    const raw = localStorage.getItem(LS_CATALOG_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? (parsed as CatalogBook[]) : null
  } catch {
    return null
  }
}

function writeCatalogSnapshot(items: CatalogBook[]): void {
  try {
    localStorage.setItem(LS_CATALOG_KEY, JSON.stringify(items))
  } catch {
    /* ignore */
  }
}

export function getCatalogSnapshot(): CatalogBook[] | undefined {
  if (catalogCache) return catalogCache
  return readCatalogSnapshot() ?? undefined
}

/**
 * 获取内置书库目录（仅 ~1 KB JSON，带内存与本地快照缓存）。
 */
export async function fetchCatalog(): Promise<CatalogBook[]> {
  if (catalogCache) return catalogCache
  if (catalogPromise) return catalogPromise

  catalogPromise = fetch(`${BASE}books/catalog.json`)
    .then(async (res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = (await res.json()) as CatalogBook[]
      catalogCache = Array.isArray(data) ? data : []
      writeCatalogSnapshot(catalogCache)
      return catalogCache
    })
    .catch((err) => {
      console.warn('[书库目录] 加载失败：', err)
      catalogPromise = null
      return readCatalogSnapshot() ?? []
    })

  return catalogPromise
}

/**
 * 启动预热：仅拉取轻量 catalog.json 元数据，绝不在首启时自动下载几十 MB 的 EPUB。
 */
export async function preloadBooks(): Promise<void> {
  await fetchCatalog()
}
