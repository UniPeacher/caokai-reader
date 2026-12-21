import { useCallback, useEffect, useRef, type RefObject } from 'react'
import type { Settings } from '../types'

interface Options {
  contentRef: RefObject<HTMLDivElement>
  viewportRef: RefObject<HTMLDivElement>
  settings: Settings
  computeScrollRatio: () => number
  restoreScrollRatio: (ratio: number) => void
  suppressChrome: () => void
  onUpdateSettings: (patch: Partial<Settings>) => void
}

interface ReadingPosition {
  content: HTMLDivElement | null
  paragraph: HTMLElement | null
  offset: number
  vertical: boolean
  ratio: number
}

function capturePosition(content: HTMLDivElement | null, vertical: boolean, ratio: number): ReadingPosition {
  const position: ReadingPosition = { content, paragraph: null, offset: 0, vertical, ratio }
  const readingLine = vertical ? window.innerWidth * 0.64 : window.innerHeight * 0.36
  let nearest = Infinity
  for (const paragraph of content?.querySelectorAll<HTMLElement>('[data-pi]') ?? []) {
    const rect = paragraph.getBoundingClientRect()
    const center = vertical ? (rect.left + rect.right) / 2 : (rect.top + rect.bottom) / 2
    const distance = Math.abs(center - readingLine)
    if (distance < nearest) {
      nearest = distance
      position.paragraph = paragraph
      position.offset = vertical ? rect.right : rect.top
    }
  }
  return position
}

export function useReaderTypography({
  contentRef, viewportRef, settings, computeScrollRatio, restoreScrollRatio, suppressChrome, onUpdateSettings,
}: Options) {
  const { fontSize, lineHeight, writingMode = 'horizontal', cursiveSource } = settings
  const vertical = writingMode === 'vertical'
  const pending = useRef<ReadingPosition | null>(null)

  useEffect(() => {
    if (!pending.current) return
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const position = pending.current
        pending.current = null
        if (!position || position.content !== contentRef.current) return
        const { paragraph, offset } = position
        if (!paragraph?.isConnected) {
          restoreScrollRatio(position.ratio)
          return
        }

        suppressChrome()
        if (position.vertical !== vertical) {
          paragraph.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' as ScrollBehavior })
        } else {
          const rect = paragraph.getBoundingClientRect()
          if (vertical) viewportRef.current?.scrollBy({ left: rect.right - offset, behavior: 'instant' as ScrollBehavior })
          else window.scrollBy({ top: rect.top - offset, behavior: 'instant' as ScrollBehavior })
        }
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [contentRef, viewportRef, fontSize, lineHeight, vertical, cursiveSource, restoreScrollRatio, suppressChrome])

  return useCallback((patch: Partial<Settings>) => {
    const changesLayout =
      (patch.writingMode !== undefined && patch.writingMode !== writingMode) ||
      (patch.fontSize !== undefined && patch.fontSize !== fontSize) ||
      (patch.lineHeight !== undefined && patch.lineHeight !== lineHeight) ||
      (patch.cursiveSource !== undefined && patch.cursiveSource !== cursiveSource)
    if (changesLayout) {
      if (!pending.current || pending.current.content !== contentRef.current) {
        pending.current = capturePosition(contentRef.current, vertical, computeScrollRatio())
      }
      suppressChrome()
    }
    onUpdateSettings(patch)
  }, [computeScrollRatio, contentRef, cursiveSource, fontSize, lineHeight, onUpdateSettings, suppressChrome, vertical, writingMode])
}
