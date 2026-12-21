import { useEffect, useRef, useState, type RefObject } from 'react'
import type { Settings } from '../types'
import type { ReaderImageSource } from '../components/ReaderImage'
import { attachGestures } from './gestures'
import { charAtPoint } from './charutil'
import {
  alignParagraphGlyphs,
  attachChapterGlyphGrid,
  buildAlignedCompareNode,
  isToggleableParagraph,
} from './glyphGrid'

export interface CharacterLocation {
  char: string
  paraIndex: number
  charOffset: number
}

interface HoldFeedback {
  x: number
  y: number
  previewX: number
  previewY: number
  below: boolean
  char: string
}

/** 视口内稳定的几何锚点：某个元素在视口坐标里的 start 边坐标（竖排取 right，横排取 top）。 */
interface ScrollAnchor {
  el: Element
  pos: number
}

interface Options {
  contentRef: RefObject<HTMLDivElement>
  viewportRef: RefObject<HTMLDivElement>
  chapterHtml: string
  spineIndex: number
  error: string | null
  compareMode: Settings['compareMode']
  isVertical: boolean
  suppressChrome: () => void
  dismissHint: () => void
  onHoldChar?: (char: string) => void
  openCharacter: (target: CharacterLocation) => void
  setImagePreview: (value: ReaderImageSource | null) => void
}

/**
 * 在竖排（或横排）视口里挑选一个当前可见、且在后续内容增删时仍留在 DOM 里的稳定锚点：
 *  - 竖排下优先使用被点段落自身的 start 边（rect.right）——长段落被点中中段时，
 *    其 start 边仍在视口右侧或仅超出视口右缘一两列（<= 视口宽度），
 *    此时用段落自身边缘做锚点最稳，不会因 compare-copy 插入/删除而选到新卡内部的节点；
 *  - 仅当段落起点离视口右缘超过一个视口宽度（极端长段落十字排）时，
 *    才回退到视口内与 span 不相交的稳定兄弟节点；
 *  - 横排下直接用段落自身 top。
 */
function readElementPos(el: Element, isVertical: boolean): number {
  const rect = el.getBoundingClientRect()
  return isVertical ? rect.right : rect.top
}

function captureScrollAnchor(
  para: HTMLElement | null,
  viewport: HTMLElement | null,
  isVertical: boolean,
): ScrollAnchor | null {
  if (isVertical && viewport) {
    const vRect = viewport.getBoundingClientRect()
    if (para) {
      const rect = para.getBoundingClientRect()
      const overlapsViewport = rect.right >= vRect.left && rect.left <= vRect.right
      // 段落的右缘（竖排起点边）在视口右侧最多一屏内即可作为锚点；
      // 进一步要求段落与视口有交集，避免把完全在右侧屏外的段落当成可见锚点。
      if (overlapsViewport && rect.right <= vRect.right + vRect.width) {
        return { el: para, pos: rect.right }
      }
    }
    // 极端长段落：找到当前真正落在视口里、且不是被操作段落/后代/compare-copy 的稳定兄弟元素。
    const root = para?.parentElement
    if (root) {
      for (const node of Array.from(root.querySelectorAll<HTMLElement>('[data-pi]'))) {
        if (!node.isConnected) continue
        if (para && (node === para || para.contains(node) || node.contains(para))) continue
        if (node.closest('.compare-copy')) continue
        const r = node.getBoundingClientRect()
        if (r.right >= vRect.left + 8 && r.right <= vRect.right - 8) return { el: node, pos: r.right }
      }
    }
    // 最后回退：视口自身右缘（scrollLeft 补偿等价于保持滚动位移为 0）。
    return { el: viewport, pos: vRect.right }
  }
  if (para) return { el: para, pos: para.getBoundingClientRect().top }
  return null
}

export function useChapterGestures({
  contentRef,
  viewportRef,
  chapterHtml,
  spineIndex,
  error,
  compareMode,
  isVertical,
  suppressChrome,
  dismissHint,
  onHoldChar,
  openCharacter,
  setImagePreview,
}: Options): HoldFeedback | null {
  const [hold, setHold] = useState<HoldFeedback | null>(null)
  const compareModeRef = useRef(compareMode)
  compareModeRef.current = compareMode
  const isVerticalRef = useRef(isVertical)
  isVerticalRef.current = isVertical
  const suppressChromeRef = useRef(suppressChrome)
  suppressChromeRef.current = suppressChrome
  const onHoldCharRef = useRef(onHoldChar)
  onHoldCharRef.current = onHoldChar

  // 点按还原 / 旁注对照 + 草楷单字等位网格 + 长按墨圈实时预览 + 单字精研
  useEffect(() => {
    const el = contentRef.current
    if (!el) return

    let settleRaf = 0
    let settleRaf2 = 0

    const applyScrollDelta = (delta: number) => {
      if (Math.abs(delta) <= 0.5) return
      suppressChromeRef.current()
      if (isVerticalRef.current) {
        viewportRef.current?.scrollBy({ left: delta, behavior: 'instant' as ScrollBehavior })
      } else {
        window.scrollBy({ top: delta, behavior: 'instant' as ScrollBehavior })
      }
    }

    const restoreAnchor = (anchor: ScrollAnchor) => {
      if (!anchor.el.isConnected) return
      applyScrollDelta(readElementPos(anchor.el, isVerticalRef.current) - anchor.pos)
    }

    /**
     * 在执行草楷切换 / 旁注展开收起前后锁定一个可见锚点的视口坐标，
     * 并在本帧与后续两帧复核（处理 content-visibility: auto 的延迟测量与字体度量重排），
     * 彻底消除点按后画面漂移。
     */
    const withScrollAnchor = (para: HTMLElement | null, mutate: () => void) => {
      if (settleRaf) {
        cancelAnimationFrame(settleRaf)
        settleRaf = 0
      }
      if (settleRaf2) {
        cancelAnimationFrame(settleRaf2)
        settleRaf2 = 0
      }
      suppressChromeRef.current()
      const anchor = captureScrollAnchor(para, viewportRef.current, isVerticalRef.current)
      mutate()
      if (!anchor) return
      restoreAnchor(anchor)
      settleRaf = requestAnimationFrame(() => {
        settleRaf = 0
        restoreAnchor(anchor)
        settleRaf2 = requestAnimationFrame(() => {
          settleRaf2 = 0
          restoreAnchor(anchor)
        })
      })
    }

    const detachGlyphGrid = attachChapterGlyphGrid(
      el,
      viewportRef.current,
      isVerticalRef.current,
      () => suppressChromeRef.current(),
    )

    const toggleCompare = (para: HTMLElement) => {
      const next = para.nextElementSibling
      if (next && next.classList.contains('compare-copy')) {
        withScrollAnchor(para, () => next.remove())
        return
      }
      withScrollAnchor(para, () => {
        el.querySelectorAll('.compare-copy').forEach((node) => node.remove())
        const compareNode = buildAlignedCompareNode(para)
        if (!compareNode) return
        para.insertAdjacentElement('afterend', compareNode)
      })
    }

    const activateParagraph = (para: HTMLElement) => {
      if (!isToggleableParagraph(para)) return
      dismissHint()
      if (compareModeRef.current === 'toggle') {
        withScrollAnchor(para, () => {
          alignParagraphGlyphs(para)
          para.classList.toggle('kai')
        })
      } else {
        toggleCompare(para)
      }
    }

    const paragraphs = Array.from(el.querySelectorAll<HTMLElement>('[data-pi]')).filter(
      isToggleableParagraph,
    )
    paragraphs.forEach((para) => {
      para.tabIndex = 0
      para.setAttribute('aria-keyshortcuts', 'Enter Space')
      para.title = '点按或按回车切换楷书对照'
    })

    // 阻止鼠标/触控点击 tabindex="0" 段落时触发浏览器原生 focus-into-view 跳动，保留键盘 Tab 聚焦。
    // 移动端触控（pointerdown / touchstart）不仅会走 mousedown，部分 WebView 还会在 pointerdown 后
    // 由 emulated mouse event 触发 focus 滚动，因此三个事件都做防护。
    const isControl = (target: Element | null) =>
      Boolean(target?.closest('button, a, input, textarea, select, [contenteditable="true"]'))

    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as Element | null
      if (!target || isControl(target)) return
      if (target.closest('[data-pi], .compare-copy')) {
        event.preventDefault()
      }
    }
    el.addEventListener('mousedown', onMouseDown)

    let touchScrollGuard: { sl: number; sy: number; x: number; y: number; t: number } | null = null
    const onPointerDownGuard = (event: PointerEvent) => {
      if (event.pointerType === 'mouse') return
      const target = event.target as Element | null
      if (!target || isControl(target) || !target.closest('[data-pi], .compare-copy')) return
      // 仅在移动端触控上阻止 pointerdown 的默认行为（可能触发 focus-into-view 滚动），
      // 键盘 Tab 聚焦不受影响；滚动由 touch-action 与 pointermove 处理，不拦截滑动。
      event.preventDefault()
      touchScrollGuard = {
        sl: viewportRef.current?.scrollLeft ?? 0,
        sy: window.scrollY,
        x: event.clientX,
        y: event.clientY,
        t: Date.now(),
      }
    }
    el.addEventListener('pointerdown', onPointerDownGuard, { passive: false })

    // 兜底：若 WebView 仍在聚焦时滚动，下一帧恢复滚动位置（仅在 pointerdown 后一帧内生效，不影响用户主动滚动）。
    const onFocusCapture = () => {
      const guard = touchScrollGuard
      if (!guard) return
      touchScrollGuard = null
      // 手指一旦滑动即视为滚动，不恢复位置
      if (Date.now() - guard.t > 350) return
      requestAnimationFrame(() => {
        suppressChromeRef.current()
        if (isVerticalRef.current) {
          const vp = viewportRef.current
          if (vp) vp.scrollBy({ left: guard.sl - vp.scrollLeft, behavior: 'instant' as ScrollBehavior })
        } else {
          window.scrollBy({ top: guard.sy - window.scrollY, behavior: 'instant' as ScrollBehavior })
        }
      })
    }
    el.addEventListener('focusin', onFocusCapture)

    const onParagraphKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      touchScrollGuard = null
      const target = event.target as HTMLElement | null
      if (target instanceof HTMLImageElement && target.matches('img.epub-img')) {
        event.preventDefault()
        if (target.currentSrc) setImagePreview({ url: target.currentSrc, alt: target.alt })
        return
      }
      const para = target?.closest<HTMLElement>('[data-pi]')
      if (!para || !el.contains(para)) return
      event.preventDefault()
      activateParagraph(para)
    }
    el.addEventListener('keydown', onParagraphKeyDown)

    const detachGestures = attachGestures(el, {
      onTap(target) {
        touchScrollGuard = null
        const image = target.closest<HTMLImageElement>('img.epub-img')
        if (image) {
          if (image.currentSrc) setImagePreview({ url: image.currentSrc, alt: image.alt })
          return
        }
        const compareBox = target.closest<HTMLElement>('.compare-copy')
        if (compareBox) {
          const ownerPara = compareBox.previousElementSibling as HTMLElement | null
          withScrollAnchor(ownerPara, () => compareBox.remove())
          dismissHint()
          return
        }
        const para = target.closest<HTMLElement>('[data-pi]')
        if (!para || !el.contains(para)) return
        activateParagraph(para)
      },
      onHoldStart(x, y) {
        const hit = charAtPoint(x, y)
        if (!hit) return
        dismissHint()
        onHoldCharRef.current?.(hit.char)
        const previewX = Math.min(window.innerWidth - 56, Math.max(56, x))
        const previewY = Math.min(window.innerHeight - 32, Math.max(150, y))
        setHold({ x, y, previewX, previewY, below: y < 180, char: hit.char })
      },
      onHoldCancel() {
        setHold(null)
      },
      onLongPress(x, y) {
        setHold(null)
        touchScrollGuard = null
        const hit = charAtPoint(x, y)
        if (!hit) return
        const pi = Number(hit.para.dataset.pi ?? '0')
        openCharacter({ char: hit.char, paraIndex: pi, charOffset: hit.cpOffset })
      },
    })

    return () => {
      if (settleRaf) cancelAnimationFrame(settleRaf)
      if (settleRaf2) cancelAnimationFrame(settleRaf2)
      detachGlyphGrid()
      detachGestures()
      el.removeEventListener('mousedown', onMouseDown)
      el.removeEventListener('pointerdown', onPointerDownGuard)
      el.removeEventListener('focusin', onFocusCapture)
      el.removeEventListener('keydown', onParagraphKeyDown)
    }
  }, [chapterHtml, contentRef, dismissHint, error, isVertical, openCharacter, setImagePreview, spineIndex, viewportRef])

  return hold
}
