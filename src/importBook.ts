import { putBookFull } from './db'
import { parseBookFromBlob, closeBook } from './epub/workerClient'
import type { BookMeta } from './types'

export async function importLocalBook(file: File): Promise<BookMeta> {
  const id = 'bk-' + (crypto.randomUUID?.() ?? Date.now() + '-' + Math.random().toString(36).slice(2))
  try {
    const { title, author, structure, cover } = await parseBookFromBlob(id, file)
    const meta = {
      id, title: title.trim() || file.name.replace(/\.epub$/i, ''), author,
      spineCount: structure.spineLength, byteSize: file.size, hasCover: Boolean(cover), addedAt: Date.now(),
    }
    await putBookFull(meta, file, structure, cover)
    return meta
  } finally {
    closeBook(id)
  }
}
