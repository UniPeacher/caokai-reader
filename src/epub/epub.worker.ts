import JSZip from 'jszip'
import { decodeSafe, mimeFromPath } from './paths'

export type WorkerRequest =
  | { id: number; type: 'openBook'; bookId: string; blob: Blob }
  | { id: number; type: 'getFileText'; bookId: string; path: string }
  | { id: number; type: 'getFileBlob'; bookId: string; path: string; mime?: string }
  | { id: number; type: 'closeBook'; bookId: string }

export type WorkerResponse =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: string }

interface WorkerGlobalLike {
  onmessage: ((ev: MessageEvent<WorkerRequest>) => void) | null
  postMessage: (message: WorkerResponse, transfer?: Transferable[]) => void
}

const workerCtx = globalThis as unknown as WorkerGlobalLike

const MAX_OPEN_BOOKS = 2
const openZips = new Map<string, JSZip>()
const opening = new Map<string, symbol>()

function touchBook(bookId: string, zip: JSZip): void {
  if (openZips.has(bookId)) {
    openZips.delete(bookId)
  }
  openZips.set(bookId, zip)
  while (openZips.size > MAX_OPEN_BOOKS) {
    const oldest = openZips.keys().next().value
    if (oldest !== undefined) openZips.delete(oldest)
    else break
  }
}

function getOpenZip(bookId: string): JSZip {
  const zip = openZips.get(bookId)
  if (!zip) throw new Error('BOOK_NOT_OPEN')
  touchBook(bookId, zip)
  return zip
}

function findZipFile(zip: JSZip, path: string): JSZip.JSZipObject | null {
  const clean = path.replace(/^\/+/, '')
  return (
    zip.file(clean) ??
    zip.file(decodeSafe(clean)) ??
    zip.file(path) ??
    null
  )
}

async function handleRequest(msg: WorkerRequest): Promise<{ result: unknown; transfer?: Transferable[] }> {
  switch (msg.type) {
    case 'openBook': {
      const token = Symbol()
      opening.set(msg.bookId, token)
      try {
        const existing = openZips.get(msg.bookId)
        const zip = existing ?? (await JSZip.loadAsync(await msg.blob.arrayBuffer()))
        const containerFile = findZipFile(zip, 'META-INF/container.xml')
        if (!containerFile) {
          throw new Error('不是有效的 EPUB 文件（缺少 container.xml）')
        }
        const containerXml = await containerFile.async('text')
        if (opening.get(msg.bookId) !== token) throw new Error('Book closed')
        touchBook(msg.bookId, zip)
        return { result: { containerXml } }
      } finally {
        if (opening.get(msg.bookId) === token) opening.delete(msg.bookId)
      }
    }

    case 'getFileText': {
      const zip = getOpenZip(msg.bookId)
      const file = findZipFile(zip, msg.path)
      if (!file) throw new Error(`文件缺失：${msg.path}`)
      const text = await file.async('text')
      return { result: text }
    }

    case 'getFileBlob': {
      const zip = getOpenZip(msg.bookId)
      const file = findZipFile(zip, msg.path)
      if (!file) return { result: null }
      const buffer = await file.async('arraybuffer')
      const mime = msg.mime || mimeFromPath(msg.path)
      return { result: { buffer, mime }, transfer: [buffer] }
    }

    case 'closeBook': {
      opening.delete(msg.bookId)
      openZips.delete(msg.bookId)
      return { result: undefined }
    }
  }
}

workerCtx.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data
  void handleRequest(msg)
    .then(({ result, transfer }) => {
      workerCtx.postMessage({ id: msg.id, ok: true, result }, transfer ?? [])
    })
    .catch((err) => {
      const message = err instanceof Error ? err.message : String(err)
      workerCtx.postMessage({ id: msg.id, ok: false, error: message })
    })
}
