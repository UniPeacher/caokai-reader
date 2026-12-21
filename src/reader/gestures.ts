export interface GestureHandlers {
  /** 轻点（位移小、时间短） */
  onTap: (target: Element, x: number, y: number) => void
  /** 长按（按住不动 450ms），返回指下坐标供取字 */
  onLongPress: (x: number, y: number) => void
  /** 按住不动 130ms 时触发，用于显示墨圈与预览气泡 */
  onHoldStart?: (x: number, y: number, target: HTMLElement | null) => void
  /** 移动超限、提前抬起、取消或长按触发后回调，用于隐藏墨圈 */
  onHoldCancel?: () => void
}

const HOLD_START_MS = 130
const LONG_PRESS_MS = 450
const MOVE_TOLERANCE = 12
const TAP_MAX_MS = 400

/**
 * 内容区的点按/长按手势。
 * 自己实现而不是用 click 事件：长按不能触发 click，滚动要取消点按，
 * 还要在长按时抑制原生的文字选择/上下文菜单。
 */
export function attachGestures(el: HTMLElement, handlers: GestureHandlers): () => void {
  let startX = 0
  let startY = 0
  let startTime = 0
  let moved = false
  let longPressConsumed = false
  let holdStarted = false
  let holdTimer: number | null = null
  let timer: number | null = null
  let activePointerId: number | null = null

  const clearTimers = () => {
    if (holdTimer !== null) {
      clearTimeout(holdTimer)
      holdTimer = null
    }
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }

  const cancelHold = () => {
    if (holdStarted) {
      holdStarted = false
      handlers.onHoldCancel?.()
    }
  }

  const onDown = (e: PointerEvent) => {
    if (activePointerId !== null) return
    if (e.pointerType === 'mouse' && e.button !== 0) return
    if (!e.isPrimary) return
    activePointerId = e.pointerId
    startX = e.clientX
    startY = e.clientY
    startTime = Date.now()
    moved = false
    longPressConsumed = false
    holdStarted = false
    clearTimers()

    const downTarget =
      e.target instanceof HTMLElement
        ? e.target
        : (e.target as Element | null)?.parentElement ?? null

    if (handlers.onHoldStart) {
      holdTimer = window.setTimeout(() => {
        holdTimer = null
        if (moved) return
        holdStarted = true
        handlers.onHoldStart?.(startX, startY, downTarget)
      }, HOLD_START_MS)
    }

    timer = window.setTimeout(() => {
      timer = null
      if (holdTimer !== null) {
        clearTimeout(holdTimer)
        holdTimer = null
      }
      if (moved) return
      longPressConsumed = true
      cancelHold()
      try {
        navigator.vibrate?.(20)
      } catch {
        /* 设备不支持振动则忽略 */
      }
      handlers.onLongPress(startX, startY)
    }, LONG_PRESS_MS)
  }

  const onMove = (e: PointerEvent) => {
    if (e.pointerId !== activePointerId) return
    if (Math.hypot(e.clientX - startX, e.clientY - startY) > MOVE_TOLERANCE) {
      moved = true
      clearTimers()
      cancelHold()
    }
  }

  const onUp = (e: PointerEvent) => {
    if (e.pointerId !== activePointerId) return
    activePointerId = null
    clearTimers()
    cancelHold()
    if (longPressConsumed) {
      longPressConsumed = false
      return
    }
    const elapsed = Date.now() - startTime
    if (!moved && elapsed < TAP_MAX_MS && e.target instanceof Element && el.contains(e.target)) {
      handlers.onTap(e.target as Element, e.clientX, e.clientY)
    }
  }

  const onCancel = (e: PointerEvent) => {
    if (e.pointerId !== activePointerId) return
    activePointerId = null
    clearTimers()
    cancelHold()
  }

  const onContextMenu = (e: Event) => e.preventDefault()
  const onBlur = () => {
    activePointerId = null
    clearTimers()
    cancelHold()
  }

  el.addEventListener('pointerdown', onDown)
  window.addEventListener('pointermove', onMove, { passive: true })
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', onCancel)
  window.addEventListener('blur', onBlur)
  el.addEventListener('contextmenu', onContextMenu)

  return () => {
    activePointerId = null
    clearTimers()
    cancelHold()
    el.removeEventListener('pointerdown', onDown)
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onCancel)
    window.removeEventListener('blur', onBlur)
    el.removeEventListener('contextmenu', onContextMenu)
  }
}
