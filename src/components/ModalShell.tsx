import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useHistoryBack } from '../historyBack'

interface ModalShellProps {
  open: boolean
  onClose: () => void
  label: string
  children: ReactNode
  panelClassName: string
  backdropClassName?: string
  initialFocusSelector?: string
  /** 是否允许底部面板下拉关闭（默认：底部面板类自动启用）。 */
  swipeToDismiss?: boolean
  /** 关闭动画期间保持挂载的时长（ms），与 CSS 退场动画一致。 */
  exitDuration?: number
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

const EXIT_MS = 180

/** 统一的弹层外壳：无重排背景滚动锁、Esc、硬件返回键关闭、焦点陷阱与焦点恢复、底部面板拖拽关闭。 */
export function ModalShell({
  open,
  onClose,
  label,
  children,
  panelClassName,
  backdropClassName = '',
  initialFocusSelector,
  swipeToDismiss,
  exitDuration = EXIT_MS,
}: ModalShellProps) {
  const backdropRef = useRef<HTMLDivElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const backdropDownRef = useRef(false)
  const onCloseRef = useRef(onClose)
  const titleId = useId()
  const [render, setRender] = useState(open)
  const [closing, setClosing] = useState(false)
  const [dragOffset, setDragOffset] = useState(0)
  const [dragging, setDragging] = useState(false)
  onCloseRef.current = onClose

  const isBottomSheet = /(^|\s)(sheet-panel|zoom-sheet)(\s|$)/.test(panelClassName) &&
    backdropClassName.split(/\s+/).includes('modal-bottom')
  const allowSwipe = swipeToDismiss ?? isBottomSheet

  // 保留挂载以播放退场动画：打开时立即渲染并清除退场态；关闭时先播放退场动画再卸载。
  const prevOpenRef = useRef(open)
  useEffect(() => {
    const wasOpen = prevOpenRef.current
    prevOpenRef.current = open
    if (open) {
      setRender(true)
      setClosing(false)
      setDragOffset(0)
      return
    }
    if (!wasOpen) return
    setClosing(true)
    const timer = window.setTimeout(() => {
      setRender(false)
      setClosing(false)
    }, Math.max(0, exitDuration))
    return () => window.clearTimeout(timer)
  }, [open, exitDuration])

  const requestClose = useCallback(() => {
    if (closing) return
    onCloseRef.current()
  }, [closing])

  // 接入浏览器历史：手机返回键 / 返回手势优先关闭当前弹层。
  useHistoryBack(open, requestClose)

  useEffect(() => {
    if (!open) return
    const previouslyFocused = document.activeElement as HTMLElement | null
    const backdrop = backdropRef.current
    const panel = panelRef.current
    const isCoarsePointer = window.matchMedia?.('(pointer: coarse)').matches ?? false

    // 不修改 document.body.style.overflow（避免滚动条消失引发整章数千节点全页重排卡顿与背景横移闪烁），
    // 改为在遮罩层精准拦截背景滚轮/触控滚动。
    const isScrollableContainer = (node: HTMLElement | null): HTMLElement | null => {
      let cur = node
      while (cur && cur !== backdrop) {
        const style = window.getComputedStyle(cur)
        const oy = style.overflowY
        const ox = style.overflowX
        if (
          ((oy === 'auto' || oy === 'scroll') && cur.scrollHeight > cur.clientHeight + 1) ||
          ((ox === 'auto' || ox === 'scroll') && cur.scrollWidth > cur.clientWidth + 1)
        ) {
          return cur
        }
        cur = cur.parentElement
      }
      return null
    }

    const onWheel = (event: WheelEvent) => {
      const target = event.target as HTMLElement | null
      const scroller = isScrollableContainer(target)
      if (!scroller) {
        event.preventDefault()
        return
      }
      const atTop = scroller.scrollTop <= 0 && event.deltaY < 0
      const atBottom =
        scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1 && event.deltaY > 0
      if (atTop || atBottom) event.preventDefault()
    }

    const onTouchMove = (event: TouchEvent) => {
      const target = event.target as HTMLElement | null
      if (!isScrollableContainer(target)) {
        event.preventDefault()
      }
    }

    backdrop?.addEventListener('wheel', onWheel, { passive: false })
    backdrop?.addEventListener('touchmove', onTouchMove, { passive: false })

    const getFocusable = () =>
      Array.from(panel?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR) ?? []).filter(
        (el) => el.getClientRects().length > 0 && el.getAttribute('aria-hidden') !== 'true',
      )

    // 触屏设备不自动聚焦输入框（避免一打开底部面板就弹出软键盘遮挡内容）；
    // 桌面端仍按偏好聚焦，便于键盘操作。
    if (!isCoarsePointer) {
      const preferred = initialFocusSelector
        ? panel?.querySelector<HTMLElement>(initialFocusSelector)
        : null
      const preferredUsable =
        preferred && !preferred.hasAttribute('disabled') && preferred.offsetParent !== null
          ? preferred
          : null
      const target = preferredUsable ?? getFocusable()[0] ?? panel
      target?.focus({ preventScroll: true })
    }

    // 软键盘弹出时把底部面板顶到可视区域上方（iOS Safari 不随 visualViewport 收缩）。
    const viewport = window.visualViewport
    const applyViewport = () => {
      if (!viewport || !backdrop) return
      const offset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)
      backdrop.style.setProperty('--keyboard-offset', `${offset}px`)
      backdrop.classList.toggle('keyboard-open', offset > 80)
    }
    applyViewport()
    viewport?.addEventListener('resize', applyViewport)
    viewport?.addEventListener('scroll', applyViewport)

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        requestClose()
        return
      }
      if (event.key !== 'Tab') return

      const focusable = getFocusable()
      if (focusable.length === 0) {
        event.preventDefault()
        panel?.focus({ preventScroll: true })
        return
      }

      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      const active = document.activeElement as HTMLElement | null
      if (event.shiftKey && (active === first || !panel?.contains(active))) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (active === last || !panel?.contains(active))) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      backdrop?.removeEventListener('wheel', onWheel)
      backdrop?.removeEventListener('touchmove', onTouchMove)
      document.removeEventListener('keydown', onKeyDown, true)
      viewport?.removeEventListener('resize', applyViewport)
      viewport?.removeEventListener('scroll', applyViewport)
      backdrop?.style.removeProperty('--keyboard-offset')
      if (previouslyFocused && previouslyFocused.isConnected && !previouslyFocused.hasAttribute('data-pi')) {
        previouslyFocused.focus({ preventScroll: true })
      }
    }
  }, [open, initialFocusSelector, requestClose])

  // —— 底部面板下拉关闭 ——
  const dragState = useRef<{ id: number; startX: number; startY: number; startTime: number; lastY: number; lastTime: number; fromHandle: boolean; engaged: boolean } | null>(null)

  const onPanelPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    backdropDownRef.current = false
    event.stopPropagation()
    if (!allowSwipe || closing || event.button > 0) return
    // 只响应触摸/触控笔的下拉手势；鼠标拖拽留给桌面端选择文字与滚动。
    if (event.pointerType === 'mouse') return
    const target = event.target as HTMLElement
    if (target.closest('button, a, input, select, textarea, label, summary, [data-no-drag]')) return
    const fromHandle = Boolean(target.closest('.sheet-handle, .sheet-header, .zoom-head'))
    dragState.current = {
      id: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startTime: performance.now(),
      lastY: event.clientY,
      lastTime: performance.now(),
      fromHandle,
      engaged: false,
    }
  }

  const onPanelPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragState.current
    if (!drag || drag.id !== event.pointerId) return
    const deltaY = event.clientY - drag.startY
    const deltaX = event.clientX - drag.startX
    if (!drag.engaged) {
      // 需先有明确的垂直下拉意图，并确认内容区位于顶部；否则交给浏览器原生滚动。
      if (Math.abs(deltaY) < 8 && Math.abs(deltaX) < 8) return
      const scroller = (event.target as HTMLElement).closest<HTMLElement>('.sheet-body, .zoom-body')
      const atTop = !scroller || scroller.scrollTop <= 0
      if (deltaY <= 0 || Math.abs(deltaY) < Math.abs(deltaX) || (!drag.fromHandle && !atTop)) {
        dragState.current = null
        return
      }
      drag.engaged = true
      setDragging(true)
      try {
        event.currentTarget.setPointerCapture(event.pointerId)
      } catch {
        // 忽略不支持指针捕获的环境。
      }
    }
    drag.lastY = event.clientY
    drag.lastTime = performance.now()
    setDragOffset(Math.max(0, deltaY))
  }

  const finishDrag = (event: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const drag = dragState.current
    if (!drag || drag.id !== event.pointerId) return
    dragState.current = null
    if (!drag.engaged) return
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    } catch {
      // ignore
    }
    setDragging(false)
    const panelHeight = panelRef.current?.offsetHeight ?? 400
    const velocity = (drag.lastY - drag.startY) / Math.max(1, drag.lastTime - drag.startTime)
    const offset = event.clientY - drag.startY
    const shouldClose = !cancelled && (offset > Math.min(140, panelHeight * 0.28) || (offset > 24 && velocity > 0.55))
    if (shouldClose) {
      // 保持面板在当前下拉位置，交给退场动画从该位置滑落。
      setDragOffset(Math.max(0, offset))
      requestClose()
    } else {
      setDragOffset(0)
    }
  }

  const onBackdropPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    backdropDownRef.current =
      event.target === event.currentTarget ||
      (event.target as HTMLElement)?.classList?.contains('modal-scrim')
  }

  const onBackdropClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const isBackdrop =
      event.target === event.currentTarget ||
      (event.target as HTMLElement)?.classList?.contains('modal-scrim')
    if (backdropDownRef.current && isBackdrop && !closing) {
      event.preventDefault()
      event.stopPropagation()
      onCloseRef.current()
    }
    backdropDownRef.current = false
  }

  if (!render) return null

  const stateClass = closing ? 'is-closing' : 'is-open'
  const dragStyle = !closing && allowSwipe && (dragging || dragOffset > 0)
    ? { transform: `translate3d(0, ${dragOffset}px, 0)`, transition: dragging ? 'none' : undefined }
    : undefined

  return createPortal(
    <div
      ref={backdropRef}
      className={`modal-backdrop ${backdropClassName} ${stateClass}`.trim()}
      onPointerDown={onBackdropPointerDown}
      onClick={onBackdropClick}
    >
      <div className="modal-scrim" aria-hidden="true" />
      <div
        ref={panelRef}
        id={titleId}
        className={`${panelClassName} ${dragging ? 'is-dragging' : ''} ${dragOffset > 0 && !dragging && !closing ? 'is-returning' : ''}`.trim()}
        style={dragStyle}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        onPointerDown={onPanelPointerDown}
        onPointerMove={onPanelPointerMove}
        onPointerUp={(event) => finishDrag(event, false)}
        onPointerCancel={(event) => finishDrag(event, true)}
        onClick={(event) => event.stopPropagation()}
      >
        {children}
      </div>
    </div>,
    document.body,
  )
}
