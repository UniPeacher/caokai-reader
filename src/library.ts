import * as local from './db'
import { fetchCatalog, getCatalogSnapshot } from './preload'
import type { BookMeta, CatalogBook } from './types'

const base = import.meta.env.BASE_URL
export interface Position { lastSpine: number; lastScrollRatio: number }

function builtin(item: CatalogBook, saved?: BookMeta): BookMeta {
  return local.withLocalProgress({
    addedAt: 0, ...saved, id: item.id, title: item.title, author: item.author,
    coverUrl: item.cover ? base + item.cover : undefined,
    byteSize: item.byteSize, spineCount: saved?.spineCount ?? item.spineCount,
  })
}

export function loadBooksSnapshot() {
  const items = getCatalogSnapshot() ?? []
  return { builtinBooks: items.map(item => builtin(item)), hasSnapshot: items.length > 0 }
}

export async function loadBooks() {
  const [catalog, books] = await Promise.all([fetchCatalog(), local.listBooks()])
  const saved = new Map(books.map(book => [book.id, book]))
  const builtinBooks = catalog.map(item => builtin(item, saved.get(item.id)))
  const ids = new Set(catalog.map(item => item.id))
  for (const book of books) {
    if (book.id.startsWith('pre:') && !ids.has(book.id)) builtinBooks.push(book)
  }
  return { builtinBooks, localBooks: books.filter(book => !book.id.startsWith('pre:')) }
}

export async function getReadingBook(id: string) {
  const saved = await local.getBookMeta(id)
  if (!id.startsWith('pre:') || (saved && await local.getBookBlob(id))) return saved
  const item = (await fetchCatalog()).find(book => book.id === id)
  if (!item) throw new Error('未找到内置典籍')
  const response = await fetch(base + item.file)
  if (!response.ok) throw new Error('无法读取内置 EPUB')
  const blob = await response.blob()
  const { parseBookFromBlob } = await import('./epub/workerClient')
  const { structure, cover } = await parseBookFromBlob(id, blob)
  const meta = { ...builtin(item, saved), spineCount: structure.spineLength, hasCover: Boolean(cover) }
  await local.putBookFull(meta, blob, structure, cover)
  return meta
}

export async function saveReadingPosition(bookId: string, position: Position) {
  await local.patchBookProgress(bookId, position)
  return 'local' as const
}
