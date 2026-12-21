import { useEffect, useRef } from 'react'

/**
 * 全局返回层栈：把「阅读器 / 底部面板 / 弹窗 / 抽屉 / 非默认标签页」等可返回的界面层
 * 接入浏览器历史记录，使 Android 返回键（以及浏览器返回手势）按用户直觉逐层关闭，
 * 而不是直接退出 PWA。
 *
 * 规则：
 * - 每打开一层就 pushState 一条带唯一 key 的历史记录；
 * - popstate 时把栈顶所有 key 与目标状态不符的层依次关闭（硬件返回触发）；
 * - 通过界面按钮主动关闭时，从栈中移除该层并调用 history.back() 回收历史记录；
 * - 若多条历史记录被同时回收（例如直接退出阅读器时其上的面板一并关闭），
 *   把已移除但暂时仍停留在栈顶的记录记入 staleKeys，下一次 popstate 发现它时继续后退跳过。
 */

interface Layer {
  key: string
  close: () => void
}

interface LayerState {
  __crLayer?: string
  [key: string]: unknown
}

const layers: Layer[] = []
const staleKeys = new Set<string>()
let listening = false
let sequence = 0

function currentState(): LayerState {
  const state = window.history.state
  return state && typeof state === 'object' ? (state as LayerState) : {}
}

function stateKeyOf(state: unknown): string | null {
  const value = state as LayerState | null
  return value && typeof value.__crLayer === 'string' ? value.__crLayer : null
}

function stepBack() {
  try {
    window.history.back()
  } catch {
    // 忽略不可用的历史记录 API。
  }
}

function onPopState(event: PopStateEvent) {
  const stateKey = stateKeyOf(event.state)

  // 栈顶连续弹出，直到当前历史记录正好对应剩余栈顶。
  while (layers.length > 0 && layers[layers.length - 1].key !== stateKey) {
    const top = layers.pop()!
    try {
      top.close()
    } catch (error) {
      console.error('[history-back] 关闭界面层失败', error)
    }
  }

  if (stateKey && staleKeys.has(stateKey)) {
    // 这是一条已被主动回收但尚未离开顶层的历史记录，继续后退跳过它。
    staleKeys.delete(stateKey)
    stepBack()
  }
}

function ensureListener() {
  if (listening || typeof window === 'undefined') return
  window.addEventListener('popstate', onPopState)
  listening = true
}

function pushLayer(close: () => void): Layer {
  ensureListener()
  const key = `cr-${Date.now().toString(36)}-${++sequence}`
  const layer: Layer = { key, close }
  try {
    const state = currentState()
    // 清空 hash 再写入：避免 #/xxx 触发多余的 hashchange / 标签切换。
    window.history.pushState({ ...state, __crLayer: key }, '', window.location.pathname + window.location.search)
  } catch {
    // 某些沙箱环境禁止改写历史记录，此时仅保留界面内的关闭按钮。
  }
  layers.push(layer)
  return layer
}

function removeLayer(layer: Layer) {
  const index = layers.indexOf(layer)
  if (index === -1) return // 已经由 popstate 弹出
  layers.splice(index, 1)
  if (stateKeyOf(window.history.state) === layer.key) {
    stepBack()
  } else {
    // 该层的记录仍在历史栈中但不在栈顶：交给 onPopState 在回退经过它时继续跳过。
    staleKeys.add(layer.key)
  }
}

/** 在 `open` 为 true 期间注册一个可由系统返回键关闭的界面层。 */
export function useHistoryBack(open: boolean, onClose: () => void): void {
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    if (!open) return
    const layer = pushLayer(() => closeRef.current())
    return () => removeLayer(layer)
  }, [open])
}
