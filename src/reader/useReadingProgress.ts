import { useCallback, useEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react'
import type { Position } from '../library'
import { saveReadingPosition } from '../library'

interface Options {
  bookId: string
  viewportRef: RefObject<HTMLDivElement>
  spineRef: MutableRefObject<number>
  mountedRef: RefObject<boolean>
  isVertical: boolean
  immersiveEnabled: boolean
}

export function useReadingProgress({
  bookId, viewportRef, spineRef, mountedRef, isVertical, immersiveEnabled,
}: Options) {
  const [progressStatus, setProgressStatus] = useState<'local' | 'error'>('local')
  const lastPositionRef = useRef<Position>()
  const saveSequenceRef = useRef(0)
  const [chromeHidden, setChromeHidden] = useState(false)
  const progressFillRef = useRef<HTMLDivElement | null>(null)
  const progressTextRef = useRef<HTMLSpanElement | null>(null)
  const scrollRatioRef = useRef(0)
  const saveTimerRef = useRef<number | null>(null)
  const chapterReadyRef = useRef(false)
  const chromeSuppressUntilRef = useRef(0)

  const computeScrollRatio = useCallback((): number => {
    if (isVertical) {
      const el = viewportRef.current
      if (!el) return scrollRatioRef.current
      const max = el.scrollWidth - el.clientWidth
      if (max <= 0) return 0
      // vertical-rl 下 scrollLeft 在现代浏览器为负值或从右向左递减
      return Math.min(1, Math.max(0, Math.abs(el.scrollLeft) / max))
    }
    const max = document.documentElement.scrollHeight - window.innerHeight
    if (max <= 0) return 0
    return Math.min(1, Math.max(0, window.scrollY / max))
  }, [isVertical, viewportRef])

  const suppressChrome = useCallback(() => {
    chromeSuppressUntilRef.current = Date.now() + 400
  }, [])

  const paintProgress = useCallback((ratio: number) => {
    if (ratio !== scrollRatioRef.current && progressFillRef.current) {
      progressFillRef.current.style.transform = `scaleX(${ratio})`
    }
    scrollRatioRef.current = ratio
    const label = `本章 ${Math.round(ratio * 100)}%`
    const text = progressTextRef.current
    if (text && text.textContent !== label) text.textContent = label
  }, [])

  const restoreScrollRatio = useCallback(
    (ratio: number) => {
      const clamped = Math.min(1, Math.max(0, ratio))
      // 程序化恢复进度时不要触发沉浸式菜单显隐。
      suppressChrome()
      if (isVertical && viewportRef.current) {
        const el = viewportRef.current
        const max = el.scrollWidth - el.clientWidth
        el.scrollLeft = -max * clamped
      } else {
        const max = document.documentElement.scrollHeight - window.innerHeight
        window.scrollTo({ top: max * clamped, behavior: 'instant' as ScrollBehavior })
      }
      // 同步更新滚动锚点，避免恢复位置后被沉浸模式误判为「向下阅读」而收起工具栏。
      restoreAnchorRef.current = isVertical
        ? Math.abs(viewportRef.current?.scrollLeft ?? 0)
        : window.scrollY
      const restored = computeScrollRatio()
      paintProgress(restored)
      // 这里刻意不覆盖 lastPositionRef：由调用方在位置稳定后调用 saveProgress 落盘，
      // 避免「目录/助手跳转后进度被预先写入的旧位置当作未变化而跳过保存」。
    },
    [computeScrollRatio, isVertical, paintProgress, suppressChrome, viewportRef],
  )

  const restoreAnchorRef = useRef(0)

  const saveProgress = useCallback((position: Position, force = false) => {
    const previous = lastPositionRef.current
    if (!force && previous?.lastSpine === position.lastSpine &&
      Math.abs(previous.lastScrollRatio - position.lastScrollRatio) < 0.001) return
    lastPositionRef.current = position
    const sequence = ++saveSequenceRef.current
    void saveReadingPosition(bookId, position).then((status) => {
      if (mountedRef.current && sequence === saveSequenceRef.current) setProgressStatus(status)
    }).catch(() => {
      if (mountedRef.current && sequence === saveSequenceRef.current) setProgressStatus('error')
    })
  }, [bookId, mountedRef])

  const retryProgress = useCallback(() => {
    const latest = lastPositionRef.current
    if (!latest) return
    saveProgress(latest, true)
  }, [saveProgress])


  const flushProgress = useCallback(() => {
    if (!chapterReadyRef.current) return
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    const ratio = mountedRef.current ? computeScrollRatio() : scrollRatioRef.current
    paintProgress(ratio)
    saveProgress({
      lastSpine: spineRef.current,
      lastScrollRatio: ratio,
    })
  }, [computeScrollRatio, mountedRef, paintProgress, saveProgress, spineRef])

  const flushProgressRef = useRef(flushProgress)
  flushProgressRef.current = flushProgress

  // 零 React 重渲染的滚动进度条 + 沉浸隐藏 + 600ms 尾沿防抖保存进度
  useEffect(() => {
    const scrollTarget: Window | HTMLElement =
      isVertical && viewportRef.current ? viewportRef.current : window
    let lastPos = restoreAnchorRef.current || (isVertical ? Math.abs(viewportRef.current?.scrollLeft ?? 0) : window.scrollY)
    let rafId = 0

    const onScroll = () => {
      if (!chapterReadyRef.current) return
      if (!rafId) rafId = requestAnimationFrame(() => {
        rafId = 0
        if (!chapterReadyRef.current) return
        const ratio = computeScrollRatio()
        paintProgress(ratio)

        if (immersiveEnabled) {
          const now = Date.now()

          // 竖排模式：左右滑动只允许隐藏菜单，绝不因回滑/边界回弹弹出菜单。
          if (isVertical) {
            const pos = Math.abs(viewportRef.current?.scrollLeft ?? 0)
            // 刚完成程序化定位/切章的前几帧，把基准值对齐到当前滚动位置，避免误触发沉浸。
            if (now < chromeSuppressUntilRef.current) {
              lastPos = pos
            } else {
              const delta = pos - lastPos
              lastPos = pos
              if (pos < 24) {
                setChromeHidden(false)
              } else if (delta > 2 && pos >= 64) {
                setChromeHidden(true)
                chromeSuppressUntilRef.current = now + 300
              }
            }
          } else if (now < chromeSuppressUntilRef.current) {
            lastPos = window.scrollY
          } else {
            const pos = window.scrollY
            const delta = pos - lastPos
            if (pos < 40 || ratio > 0.985) {
              setChromeHidden(false)
              lastPos = pos
            } else if (delta > 48) {
              setChromeHidden(true)
              lastPos = pos
            } else if (delta < -32) {
              setChromeHidden(false)
              lastPos = pos
            }
          }
        }
      })

      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current)
      }
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null
        saveProgress({
          lastSpine: spineRef.current,
          lastScrollRatio: scrollRatioRef.current,
        })
      }, 600)
    }

    const onHide = () => {
      if (document.visibilityState === 'hidden') flushProgress()
    }

    scrollTarget.addEventListener('scroll', onScroll, { passive: true })
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', flushProgress)

    return () => {
      if (rafId) cancelAnimationFrame(rafId)
      scrollTarget.removeEventListener('scroll', onScroll)
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', flushProgress)
    }
  }, [computeScrollRatio, flushProgress, immersiveEnabled, isVertical, paintProgress, saveProgress, spineRef, viewportRef])

  useEffect(() => {
    if (!immersiveEnabled) setChromeHidden(false)
  }, [immersiveEnabled])

  return {
    progressStatus, retryProgress, chromeHidden, setChromeHidden, progressFillRef, progressTextRef,
    saveTimerRef, chapterReadyRef, suppressChrome,
    computeScrollRatio, restoreScrollRatio, saveProgress, flushProgress, flushProgressRef,
  }
}
