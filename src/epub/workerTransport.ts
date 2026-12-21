import type { WorkerRequest, WorkerResponse } from './epub.worker'

let workerInstance: Worker | null = null
let nextReqId = 1
const pending = new Map<
  number,
  { resolve: (val: unknown) => void; reject: (err: Error) => void }
>()

type WorkerPayload =
  | { type: 'openBook'; bookId: string; blob: Blob }
  | { type: 'getFileText'; bookId: string; path: string }
  | { type: 'getFileBlob'; bookId: string; path: string; mime?: string }
  | { type: 'closeBook'; bookId: string }

function resetWorker(reason: string): void {
  if (workerInstance) {
    workerInstance.terminate()
    workerInstance = null
  }
  for (const { reject } of pending.values()) {
    reject(new Error(reason))
  }
  pending.clear()
}

function getWorker(): Worker {
  if (workerInstance) return workerInstance
  const worker = new Worker(new URL('./epub.worker.ts', import.meta.url), {
    type: 'module',
  })
  worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
    const msg = ev.data
    const entry = pending.get(msg.id)
    if (!entry) return
    pending.delete(msg.id)
    if (msg.ok) entry.resolve(msg.result)
    else entry.reject(new Error(msg.error))
  }
  worker.onerror = (ev) => {
    resetWorker(ev.message || 'EPUB Worker 运行错误')
  }
  worker.onmessageerror = () => {
    resetWorker('EPUB Worker 消息反序列化失败')
  }
  workerInstance = worker
  return worker
}

export function callWorker<T>(payload: WorkerPayload): Promise<T> {
  const worker = getWorker()
  const id = nextReqId++
  return new Promise<T>((resolve, reject) => {
    pending.set(id, {
      resolve: resolve as (val: unknown) => void,
      reject,
    })
    try {
      worker.postMessage({ ...payload, id } satisfies WorkerRequest)
    } catch (error) {
      pending.delete(id)
      reject(error)
    }
  })
}

export function closeWorkerBook(bookId: string): void {
  if (workerInstance) {
    void callWorker<void>({ type: 'closeBook', bookId }).catch(() => undefined)
  }
}
