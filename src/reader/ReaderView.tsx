import { lazy, memo, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import type { BookMeta, BookTocCache, JumpTarget, Settings, TocEntry } from '../types'
import {
  addCollection,
  hasCollection,
  removeCollection,
} from '../db'
import { getReadingBook } from '../library'
import {
  closeBook,
  getBookStructure,
  loadChapterFast,
  prefetchChapter,
} from '../epub/workerClient'
import { useChapterGestures, type CharacterLocation } from './useChapterGestures'
import { useChapterImages } from './useChapterImages'
import { useReaderTypography } from './useReaderTypography'
import { useReadingProgress } from './useReadingProgress'
import { highlightCharInPara } from './charutil'
import { ensureWenKaiFont, loadFontChunkIndex, preloadCharGlyphs, warmZoomResources } from '../fonts'
import { ReaderImage, type ReaderImageSource } from '../components/ReaderImage'
import { Toast } from '../components/Toast'

const CharZoomOverlay = lazy(() =>
  import('../components/CharZoomOverlay').then((m) => ({ default: m.CharZoomOverlay })),
)
const TocDrawer = lazy(() =>
  import('../components/TocDrawer').then((m) => ({ default: m.TocDrawer })),
)
const ReaderSettingsSheet = lazy(() =>
  import('../components/ReaderSettingsSheet').then((m) => ({ default: m.ReaderSettingsSheet })),
)
const ReadingAssistant = lazy(() =>
  import('../components/ReadingAssistant').then((m) => ({ default: m.ReadingAssistant })),
)

type TraditionalConverter = (char: string) => string
let traditionalConverter: TraditionalConverter | null = null
let traditionalImport: Promise<TraditionalConverter> | null = null

function loadTraditionalConverter(): Promise<TraditionalConverter> {
  if (traditionalConverter) return Promise.resolve(traditionalConverter)
  if (!traditionalImport) {
    traditionalImport = import('./traditional')
      .then(({ toTraditionalKai }) => {
        traditionalConverter = toTraditionalKai
        return toTraditionalKai
      })
      .catch((error) => {
        traditionalImport = null
        throw error
      })
  }
  return traditionalImport
}

function preloadTraditionalChar(char: string): void {
  const converter = traditionalConverter
  if (converter) {
    preloadCharGlyphs(char, converter(char))
    return
  }
  preloadCharGlyphs(char)
  void loadTraditionalConverter()
    .then((conv) => preloadCharGlyphs(char, conv(char)))
    .catch(() => undefined)
}

interface Props {
  bookId: string
  jumpTarget?: JumpTarget | null
  settings: Settings
  onUpdateSettings: (patch: Partial<Settings>) => void
  onBack: () => void
}

const ChapterContent = memo(function ChapterContent({
  html,
  contentRef,
  fontSize,
  lineHeight,
}: {
  html: string
  contentRef: React.RefObject<HTMLDivElement>
  fontSize: number
  lineHeight: number
}) {
  return (
    <div
      ref={contentRef}
      className="reader-content"
      style={
        {
          '--reader-fs': `${fontSize}px`,
          '--reader-lh': String(lineHeight),
        } as React.CSSProperties
      }
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
})

/** 关闭时为浮层保留最后一次数据，让退场动画期间内容不闪空。 */
function useExitValue<T>(value: T | null, delay = 200): T | null {
  const [kept, setKept] = useState<T | null>(value)
  useEffect(() => {
    if (value !== null) {
      setKept(value)
      return
    }
    const timer = window.setTimeout(() => setKept(null), delay)
    return () => window.clearTimeout(timer)
  }, [value, delay])
  return value ?? kept
}

function ReaderGlyph({ name }: { name: 'back' | 'prev' | 'next' | 'toc' }) {
  return (
    <svg
      className="reader-glyph"
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {name === 'back' && <path d="m14 6-6 6 6 6" />}
      {name === 'prev' && <path d="m14 6-6 6 6 6" />}
      {name === 'next' && <path d="m10 6 6 6-6 6" />}
      {name === 'toc' && (
        <>
          <path d="M9 6h11M9 12h11M9 18h11" />
          <path d="M4 6h.01M4 12h.01M4 18h.01" />
        </>
      )}
    </svg>
  )
}

export function ReaderView({
  bookId,
  jumpTarget,
  settings,
  onUpdateSettings,
  onBack,
}: Props) {
  const [meta, setMeta] = useState<BookMeta | null>(null)
  const [structure, setStructure] = useState<BookTocCache | null>(null)
  const [spineIndex, setSpineIndex] = useState<number>(0)
  const [chapterHtml, setChapterHtml] = useState<string>('')
  const [chapterTitle, setChapterTitle] = useState<string>('')
  const [loading, setLoading] = useState<boolean>(true)
  const [error, setError] = useState<string | null>(null)
  const [openAttempt, setOpenAttempt] = useState(0)
  const [imagePreview, setImagePreview] = useState<ReaderImageSource | null>(null)
  const [tocOpen, setTocOpen] = useState(false)
  const [tocMounted, setTocMounted] = useState(false)
  const [activeFragment, setActiveFragment] = useState<string | undefined>(undefined)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [sheetMounted, setSheetMounted] = useState(false)
  const [assistantProgress, setAssistantProgress] = useState<number | null>(null)
  const [overlay, setOverlay] = useState<CharacterLocation | null>(null)
  const [overlayCollected, setOverlayCollected] = useState(false)
  const [collectPending, setCollectPending] = useState(false)
  const [collectError, setCollectError] = useState<string | null>(null)
  const [collectionReadFailed, setCollectionReadFailed] = useState(false)
  const [hintVisible, setHintVisible] = useState(() => {
    try {
      return localStorage.getItem('cr_gesture_hint_seen') !== '1'
    } catch {
      return true
    }
  })

  useEffect(() => { if (tocOpen) setTocMounted(true) }, [tocOpen])
  useEffect(() => { if (sheetOpen) setSheetMounted(true) }, [sheetOpen])

  const shownOverlay = useExitValue(overlay)
  const shownAssistant = useExitValue(assistantProgress)
  const shownImage = useExitValue(imagePreview)

  const viewportRef = useRef<HTMLDivElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)

  const writingMode = settings.writingMode ?? 'horizontal'
  const isVertical = writingMode === 'vertical'
  const immersiveEnabled = settings.immersiveMode !== false

  useEffect(() => {
    if (!hintVisible) return
    const timer = window.setTimeout(() => setHintVisible(false), 6500)
    return () => window.clearTimeout(timer)
  }, [hintVisible])

  const dismissHint = useCallback(() => {
    setHintVisible(false)
    try {
      localStorage.setItem('cr_gesture_hint_seen', '1')
    } catch {
      // 忽略隐私模式下的存储限制。
    }
  }, [])

  const spineRef = useRef(spineIndex)
  spineRef.current = spineIndex
  const loadSeqRef = useRef(0)
  const retryTargetRef = useRef<{ index: number; options?: { scrollRatio?: number; fragment?: string; jump?: JumpTarget | null; skipSave?: boolean } } | null>(null)
  const loadingRef = useRef(false)
  const mountedRef = useRef(true)
  const collectionRequestRef = useRef(0)
  const collectionCacheRef = useRef<Map<string, boolean>>(new Map())

  // 文楷样式表按需注入；单字精研资源延后到阅读器稳定后的空闲期，避免抢占首章带宽。
  useEffect(() => {
    void ensureWenKaiFont()
  }, [])

  useEffect(() => {
    const warm = () => {
      warmZoomResources()
      void loadFontChunkIndex().catch(() => undefined)
      void import('../components/CharZoomOverlay').catch(() => undefined)
      void loadTraditionalConverter().catch(() => undefined)
    }
    const idle = typeof window.requestIdleCallback === 'function'
    const timer = idle
      ? window.requestIdleCallback(warm, { timeout: 1000 })
      : window.setTimeout(warm, 800)
    return () => {
      if (idle) window.cancelIdleCallback(timer)
      else window.clearTimeout(timer)
    }
  }, [])
  const {
    progressStatus, retryProgress, chromeHidden, setChromeHidden, progressFillRef, progressTextRef,
    saveTimerRef, chapterReadyRef, suppressChrome,
    computeScrollRatio, restoreScrollRatio, saveProgress, flushProgress, flushProgressRef,
  } = useReadingProgress({ bookId, viewportRef, spineRef, mountedRef, isVertical, immersiveEnabled })

  const handleUpdateSettings = useReaderTypography({
    contentRef, viewportRef, settings, computeScrollRatio, restoreScrollRatio, suppressChrome, onUpdateSettings,
  })
  const restoreScrollRatioRef = useRef(restoreScrollRatio)
  restoreScrollRatioRef.current = restoreScrollRatio

  const findAnchorElement = useCallback((fragment: string): HTMLElement | null => {
    const root = contentRef.current
    if (!root || !fragment) return null
    for (const el of Array.from(root.querySelectorAll<HTMLElement>('[data-epub-id]'))) {
      if (el.dataset.epubId === fragment) return el
    }
    return null
  }, [])

  const scrollToFragment = useCallback(
    (fragment: string, onSettled?: () => void, snapTop = false): boolean => {
      const target = snapTop ? (contentRef.current?.querySelector<HTMLElement>('[data-pi]') ?? findAnchorElement(fragment)) : findAnchorElement(fragment)
      if (!target) return false
      const align = () => {
        if (!target.isConnected) return
        suppressChrome()
        if (isVertical && viewportRef.current) {
          const viewport = viewportRef.current
          const vRect = viewport.getBoundingClientRect()
          const tRect = target.getBoundingClientRect()
          // vertical-rl：有 fragment 锚点时略留起始边距；回到章首则对齐到正文最右端。
          const inset = snapTop ? 0 : 40
          const delta = tRect.right - (vRect.right - inset)
          viewport.scrollBy({ left: delta, behavior: 'instant' as ScrollBehavior })
          if (snapTop && Math.abs(viewport.scrollLeft) < 2) viewport.scrollLeft = 0
        } else {
          const rect = target.getBoundingClientRect()
          const top = Math.max(0, window.scrollY + rect.top - 72)
          window.scrollTo({ top, behavior: 'instant' as ScrollBehavior })
        }
      }
      align()
      // 长章存在 content-visibility: auto 虚拟化段落，滚动后下一帧目标附近段落才完成真实布局，再校准一次。
      requestAnimationFrame(() => {
        align()
        onSettled?.()
      })
      return true
    },
    [findAnchorElement, isVertical, suppressChrome],
  )

  const scrollToFragmentRef = useRef(scrollToFragment)
  scrollToFragmentRef.current = scrollToFragment

  const detectActiveFragment = useCallback((): string | undefined => {
    const root = contentRef.current
    if (!root) return undefined
    const anchors = Array.from(root.querySelectorAll<HTMLElement>('[data-epub-id]'))
    if (!anchors.length) return undefined

    const tocEntries = structure?.toc ?? []
    const validFragments = new Set(
      tocEntries
        .filter((item) => item.spineIndex === spineRef.current && item.fragment)
        .map((item) => item.fragment!),
    )
    if (!validFragments.size) return undefined

    let current: string | undefined
    if (isVertical && viewportRef.current) {
      const vRect = viewportRef.current.getBoundingClientRect()
      const threshold = vRect.right - Math.min(180, vRect.width * 0.35)
      for (const el of anchors) {
        const id = el.dataset.epubId
        if (!id || !validFragments.has(id)) continue
        if (el.getBoundingClientRect().right >= threshold) {
          current = id
        } else {
          break
        }
      }
      return current
    }

    const threshold = 136
    for (const el of anchors) {
      const id = el.dataset.epubId
      if (!id || !validFragments.has(id)) continue
      if (el.getBoundingClientRect().top <= threshold) {
        current = id
      } else {
        break
      }
    }
    return current
  }, [isVertical, structure?.toc])

  const openTocDrawer = useCallback(() => {
    setActiveFragment(detectActiveFragment())
    setTocOpen(true)
  }, [detectActiveFragment])

  const loadSpine = useCallback(
    async (
      targetIndex: number,
      opts?: { scrollRatio?: number; fragment?: string; jump?: JumpTarget | null; skipSave?: boolean },
    ) => {
      if (loadingRef.current || !mountedRef.current) return
      retryTargetRef.current = { index: targetIndex, options: opts }
      if (chapterReadyRef.current) flushProgress()
      chapterReadyRef.current = false
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
      }
      loadingRef.current = true
      const seq = ++loadSeqRef.current
      setLoading(true)
      setError(null)
      try {
        const ch = await loadChapterFast(bookId, targetIndex)
        if (!mountedRef.current || seq !== loadSeqRef.current) return

        setSpineIndex(targetIndex)
        spineRef.current = targetIndex
        setChapterHtml(ch.html)
        setChapterTitle(ch.title)
        setLoading(false)
        loadingRef.current = false

        if (!opts?.skipSave && !opts?.fragment && !opts?.jump) {
          saveProgress({
            lastSpine: targetIndex,
            lastScrollRatio: opts?.scrollRatio ?? 0,
          })
        }

        // 后台预取前后章，翻章零等待
        prefetchChapter(bookId, targetIndex)

        // 恢复滚动位置、页内锚点或高亮目标生字
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            if (seq !== loadSeqRef.current || !mountedRef.current) return
            const jump = opts?.jump
            if (jump && jump.paraIndex !== undefined && contentRef.current) {
              const para = contentRef.current.querySelector<HTMLElement>(
                `[data-pi="${jump.paraIndex}"]`,
              )
              if (para) {
                para.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior })
                if (jump.highlight && jump.charOffset !== undefined) {
                  const span = highlightCharInPara(para, jump.charOffset)
                  if (span) {
                    span.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' as ScrollBehavior })
                    window.setTimeout(() => {
                      const parent = span.parentNode
                      if (!parent) return
                      parent.replaceChild(document.createTextNode(span.textContent ?? ''), span)
                      parent.normalize()
                    }, 2600)
                  }
                }
                chapterReadyRef.current = true
                flushProgressRef.current()
                return
              }
            }
            if (opts?.fragment && scrollToFragmentRef.current(opts.fragment, () => {
              if (seq !== loadSeqRef.current || !mountedRef.current) return
              chapterReadyRef.current = true
              flushProgressRef.current()
            }, opts.scrollRatio === 0)) {
              return
            }
            restoreScrollRatioRef.current(opts?.scrollRatio ?? 0)
            chapterReadyRef.current = true
            flushProgressRef.current()
          })
        })
      } catch (e) {
        if (!mountedRef.current || seq !== loadSeqRef.current) return
        setLoading(false)
        loadingRef.current = false
        setError(e instanceof Error ? e.message : '章节加载失败')
      }
    },
    [bookId, chapterReadyRef, flushProgress, scrollToFragment, saveProgress, saveTimerRef],
  )

  useEffect(() => {
    let cancelled = false
    mountedRef.current = true
    setLoading(true)
    setError(null)

    void (async () => {
      try {
        const bookMeta = await getReadingBook(bookId)
        if (cancelled) return
        if (!bookMeta) {
          setError('未找到该书籍记录')
          setLoading(false)
          return
        }
        setMeta(bookMeta)

        const bookStruct = await getBookStructure(bookId)
        if (cancelled) return
        setStructure(bookStruct)

        const maxSpine = Math.max(0, bookStruct.spineLength - 1)
        const initialSpine = Math.min(
          maxSpine,
          Math.max(
            0,
            jumpTarget?.spineIndex ??
              bookMeta.lastSpine ??
              0,
          ),
        )
        const initialRatio = jumpTarget
          ? 0
          : (bookMeta.lastScrollRatio ?? 0)

        await loadSpine(initialSpine, {
          scrollRatio: initialRatio,
          jump: jumpTarget,
          skipSave: true,
        })
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : '打开书籍失败')
          setLoading(false)
        }
      }
    })()

    return () => {
      cancelled = true
      mountedRef.current = false
      loadSeqRef.current += 1
      if (chapterReadyRef.current) flushProgressRef.current()
      chapterReadyRef.current = false
      closeBook(bookId)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookId, jumpTarget, openAttempt])

  useChapterImages(contentRef, viewportRef, bookId, chapterHtml, spineIndex, error, isVertical)

  const handleHoldChar = useCallback((char: string) => {
    void import('../components/CharZoomOverlay').catch(() => undefined)
    void loadFontChunkIndex().catch(() => undefined)
    preloadTraditionalChar(char)
    const cacheKey = `${bookId}\0${char}`
    if (!collectionCacheRef.current.has(cacheKey)) {
      void hasCollection(char, bookId)
        .then((collected) => {
          collectionCacheRef.current.set(cacheKey, collected)
        })
        .catch(() => undefined)
    }
  }, [bookId])

  const openCharacter = useCallback((target: CharacterLocation) => {
    const requestId = ++collectionRequestRef.current
    const cacheKey = `${bookId}\0${target.char}`
    const cached = collectionCacheRef.current.get(cacheKey)
    void import('../components/CharZoomOverlay').catch(() => undefined)
    void loadFontChunkIndex().catch(() => undefined)
    preloadTraditionalChar(target.char)
    setCollectError(null)
    setCollectionReadFailed(false)
    if (cached !== undefined) {
      setOverlayCollected(cached)
      setCollectPending(false)
      setOverlay(target)
      return
    }

    let timeout: number | undefined
    let settled = false
    const query = hasCollection(target.char, bookId)
    void query.then((collected) => {
      settled = true
      if (timeout !== undefined) window.clearTimeout(timeout)
      collectionCacheRef.current.set(cacheKey, collected)
      if (requestId !== collectionRequestRef.current || !mountedRef.current) return
      setOverlayCollected(collected)
      setCollectPending(false)
      setOverlay(target)
    }).catch(() => {
      settled = true
      if (timeout !== undefined) window.clearTimeout(timeout)
      if (requestId === collectionRequestRef.current && mountedRef.current) {
        setCollectionReadFailed(true)
        setCollectError('生字本状态读取失败，请关闭后重试。')
        setCollectPending(false)
        setOverlayCollected(false)
        setOverlay(target)
      }
    })
    timeout = window.setTimeout(() => {
      if (settled || requestId !== collectionRequestRef.current || !mountedRef.current) return
      setCollectPending(true)
      setOverlayCollected(false)
      setOverlay(target)
    }, 60)
  }, [bookId])

  const hold = useChapterGestures({
    contentRef,
    viewportRef,
    chapterHtml,
    spineIndex,
    error,
    compareMode: settings.compareMode,
    isVertical,
    suppressChrome,
    dismissHint,
    onHoldChar: handleHoldChar,
    openCharacter,
    setImagePreview,
  })

  const closeOverlay = useCallback(() => {
    collectionRequestRef.current += 1
    setCollectError(null)
    setCollectionReadFailed(false)
    setOverlay(null)
  }, [])

  // 键盘快捷翻章与关闭弹窗
  const spineLength = structure?.spineLength ?? meta?.spineCount ?? 0
  const hasPrev = spineIndex > 0
  const hasNext = spineLength > 0 && spineIndex < spineLength - 1

  const goPrev = useCallback(() => {
    if (!hasPrev || loadingRef.current) return
    void loadSpine(spineIndex - 1, { scrollRatio: 0 })
  }, [hasPrev, loadSpine, spineIndex])

  const goNext = useCallback(() => {
    if (!hasNext || loadingRef.current) return
    void loadSpine(spineIndex + 1, { scrollRatio: 0 })
  }, [hasNext, loadSpine, spineIndex])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (overlay) closeOverlay()
        else if (sheetOpen) setSheetOpen(false)
        else if (tocOpen) setTocOpen(false)
        else if (assistantProgress !== null) setAssistantProgress(null)
        return
      }
      if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.shiftKey) return
      if (overlay || sheetOpen || tocOpen || assistantProgress !== null || imagePreview) return
      const target = e.target as HTMLElement | null
      if (target?.closest('input, textarea, select, [contenteditable="true"], button, [role="slider"]')) return
      if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault()
        if (e.repeat) return
        if (e.key === 'ArrowLeft') goPrev()
        else goNext()
      } else if (isVertical && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault()
        const viewport = viewportRef.current
        if (viewport) viewport.scrollBy({ left: (e.key === 'ArrowLeft' ? -1 : 1) * viewport.clientWidth * 0.8, behavior: 'instant' as ScrollBehavior })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [goNext, goPrev, overlay, sheetOpen, tocOpen, closeOverlay, assistantProgress, isVertical, imagePreview])

  const resetAllReveals = useCallback(() => {
    const el = contentRef.current
    if (!el) return
    const readingLine = isVertical ? window.innerWidth * 0.64 : window.innerHeight * 0.36
    let anchor: HTMLElement | null = null
    let nearest = Infinity
    for (const para of el.querySelectorAll<HTMLElement>('[data-pi]')) {
      const rect = para.getBoundingClientRect()
      const center = isVertical ? (rect.left + rect.right) / 2 : (rect.top + rect.bottom) / 2
      const distance = Math.abs(center - readingLine)
      if (distance < nearest) {
        nearest = distance
        anchor = para
      }
    }
    const before = anchor
      ? (isVertical ? anchor.getBoundingClientRect().right : anchor.getBoundingClientRect().top)
      : null

    suppressChrome()
    el.querySelectorAll('.kai').forEach((n) => n.classList.remove('kai'))
    el.querySelectorAll('.compare-copy').forEach((n) => n.remove())

    if (anchor && before !== null && anchor.isConnected) {
      const after = isVertical ? anchor.getBoundingClientRect().right : anchor.getBoundingClientRect().top
      const delta = after - before
      if (Math.abs(delta) > 0.5) {
        if (isVertical) viewportRef.current?.scrollBy({ left: delta, behavior: 'instant' as ScrollBehavior })
        else window.scrollBy({ top: delta, behavior: 'instant' as ScrollBehavior })
      }
    }
  }, [isVertical, suppressChrome])

  const handleToggleCollect = useCallback(async () => {
    if (!overlay || !meta || collectPending) return
    const requestId = ++collectionRequestRef.current
    setCollectPending(true)
    setCollectError(null)
    try {
      const cacheKey = `${bookId}\0${overlay.char}`
      if (overlayCollected) {
        await removeCollection(overlay.char, bookId)
        collectionCacheRef.current.set(cacheKey, false)
        if (requestId === collectionRequestRef.current) setOverlayCollected(false)
      } else {
        await addCollection({
          char: overlay.char,
          bookId,
          bookTitle: meta.title,
          spineIndex,
          paraIndex: overlay.paraIndex,
          charOffset: overlay.charOffset,
          chapterTitle: chapterTitle || undefined,
          createdAt: Date.now(),
        })
        collectionCacheRef.current.set(cacheKey, true)
        if (requestId === collectionRequestRef.current) setOverlayCollected(true)
      }
    } catch (error) {
      if (requestId === collectionRequestRef.current) {
        setCollectError(error instanceof Error ? error.message : '操作失败，请稍后重试')
      }
    } finally {
      if (requestId === collectionRequestRef.current) setCollectPending(false)
    }
  }, [bookId, chapterTitle, collectPending, meta, overlay, overlayCollected, spineIndex])

  const toggleOverlayCollect = useCallback(() => {
    void handleToggleCollect()
  }, [handleToggleCollect])

  const hasModal = Boolean(overlay || sheetOpen || tocOpen || assistantProgress !== null || imagePreview)
  const shellClass = [
    'reader-shell',
    chromeHidden ? 'chrome-hidden' : '',
    isVertical ? 'mode-vertical' : '',
    hasModal ? 'has-modal' : '',
  ]
    .filter(Boolean)
    .join(' ')
  const chromeTabIndex = chromeHidden ? -1 : 0

  return (
    <div className={shellClass}>
      {/* 顶部 2.5px 朱砂细进度条（GPU scaleX，零重排） */}
      <div className="reader-progress-track" aria-hidden="true">
        <div
          ref={progressFillRef}
          className="reader-progress-fill"
          style={{ width: '100%', transformOrigin: 'left center', transform: 'scaleX(0)' }}
        />
      </div>

      {loading && (
        <div className="reader-loading-bar" role="status" aria-live="polite">
          <span className="sr-only">章节加载中</span>
        </div>
      )}

      {(progressStatus === 'error') && (
        <Toast
          message="阅读进度保存失败"
          actionLabel="立即重试"
          onAction={retryProgress}
          tone={progressStatus === 'error' ? 'error' : 'info'}
        />
      )}

      {/* 顶部阅读栏：只保留返回、章节与排版入口 */}
      <header className={`reader-top${chromeHidden ? ' chrome-hidden' : ''}`} aria-hidden={chromeHidden}>
        <button
          type="button"
          tabIndex={chromeTabIndex}
          className="btn-icon reader-back"
          aria-label="返回书架"
          onClick={() => {
            if (hasModal) {
              // 有面板打开时，返回键先关闭最上层面板。
              if (overlay) closeOverlay()
              else if (sheetOpen) setSheetOpen(false)
              else if (tocOpen) setTocOpen(false)
              else if (assistantProgress !== null) setAssistantProgress(null)
              else if (imagePreview) setImagePreview(null)
              return
            }
            flushProgress()
            onBack()
          }}
        >
          <ReaderGlyph name="back" />
        </button>
        <div className="reader-titles">
          <div className="reader-ch-title">
            {chapterTitle || (spineLength ? `第 ${spineIndex + 1} / ${spineLength} 节` : '展卷中…')}
          </div>
          <div className="reader-book-title">
            <span className="reader-book-name">{meta?.title ?? '草楷阅读'}</span>
            <button type="button" tabIndex={chromeTabIndex} className="reader-progress-button" aria-label="查看本章进度与阅读助手" onClick={() => setAssistantProgress(computeScrollRatio())}><span ref={progressTextRef} className="reader-progress-text">本章 0%</span></button>
          </div>
        </div>
        <button
          type="button"
          tabIndex={chromeTabIndex}
          className="reader-settings-trigger"
          aria-label="打开排版设置"
          onClick={() => setSheetOpen(true)}
        >
          Aa
        </button>
      </header>

      {/* 正文视口 */}
      <main ref={viewportRef} className="reader-viewport" aria-busy={loading}>
        {error ? (
          <div className="empty-state reader-error">
            <div className="empty-seal">误</div>
            <h2>这一页暂时未能展开</h2>
            <p>{error}</p>
            <button type="button" className="btn-primary" onClick={() => {
              const target = retryTargetRef.current
              if (target) void loadSpine(target.index, target.options)
              setOpenAttempt((attempt) => attempt + 1)
            }}>重试</button>
            <button type="button" className="btn-ghost" onClick={onBack}>
              返回书架
            </button>
          </div>
        ) : (
          <>
            <ChapterContent
              key={spineIndex}
              html={chapterHtml}
              contentRef={contentRef}
              fontSize={settings.fontSize}
              lineHeight={settings.lineHeight}
            />

            {!loading && spineLength > 1 && (
              <div className="reader-chapter-nav">
                <button type="button" disabled={!hasPrev || loading} onClick={goPrev}>
                  <ReaderGlyph name="prev" /> 上一章
                </button>
                <button type="button" disabled={!hasNext || loading} onClick={goNext}>
                  下一章 <ReaderGlyph name="next" />
                </button>
              </div>
            )}
          </>
        )}
      </main>

      {/* 首次阅读提示：轻量、可关闭、交互后即消失 */}
      {hintVisible && !chromeHidden && !loading && !error && (
        <div className="reader-gesture-hint" role="status">
          <span><b>轻点段落</b> 现楷书</span>
          <span className="hint-divider" aria-hidden="true" />
          <span><b>长按单字</b> 精研草法</span>
          <button type="button" aria-label="关闭操作提示" onClick={dismissHint}>×</button>
        </div>
      )}

      {/* 底部悬浮工具坞 */}
      <footer className={`reader-bottom${chromeHidden ? ' chrome-hidden' : ''}`} aria-label="阅读工具栏" aria-hidden={chromeHidden}>
        <button type="button" tabIndex={chromeTabIndex} disabled={!hasPrev || loading} onClick={goPrev}>
          <ReaderGlyph name="prev" />
          <span>上一章</span>
        </button>
        <button type="button" tabIndex={chromeTabIndex} disabled={loading || Boolean(error)} onClick={openTocDrawer}>
          <ReaderGlyph name="toc" />
          <span>目录 {spineLength > 0 ? `${spineIndex + 1}/${spineLength}` : ''}</span>
        </button>
        <button type="button" tabIndex={chromeTabIndex} disabled={loading || Boolean(error)} onClick={() => setAssistantProgress(computeScrollRatio())}>
          <span className="type-icon">字</span>
          <span>阅读助手</span>
        </button>
        <button type="button" tabIndex={chromeTabIndex} disabled={!hasNext || loading} onClick={goNext}>
          <ReaderGlyph name="next" />
          <span>下一章</span>
        </button>
      </footer>

      {/* 沉浸隐藏时的低存在感唤出按钮 */}
      {chromeHidden && (
        <button
          type="button"
          className="chrome-reveal-fab"
          aria-label="显示阅读菜单"
          onClick={() => setChromeHidden(false)}
        >
          <ReaderGlyph name="toc" /><span className="reveal-label">菜单</span>
        </button>
      )}

      {/* 长按 130ms~450ms 墨圈与指尖上方单字预览 */}
      {hold && (
        <>
          <div className="hold-ring" style={{ left: hold.x, top: hold.y }} aria-hidden="true" />
          <div
            className={`hold-preview${hold.below ? ' below' : ''}`}
            style={{ left: hold.previewX, top: hold.previewY }}
            aria-hidden="true"
          >
            <span style={{ fontFamily: 'var(--font-cursive)' }}>{hold.char}</span>
            <span style={{ fontFamily: 'var(--font-kai)', color: 'var(--accent)', fontSize: '1.35rem' }}>
              {hold.char}
            </span>
            <small>继续按住</small>
          </div>
        </>
      )}

      {/* 目录抽屉（仅在打开时挂载，避免长按/手势状态更新时重复渲染数百条目录 VDOM） */}
      {tocMounted && (
        <Suspense fallback={null}>
          <TocDrawer
            open={tocOpen}
            toc={structure?.toc ?? []}
            spineTitles={structure?.spineTitles ?? []}
            currentSpine={spineIndex}
            activeFragment={activeFragment}
            onSelect={(entry: TocEntry) => {
              if (entry.spineIndex === spineRef.current) {
                setActiveFragment(entry.fragment)
                if (entry.title) setChapterTitle(entry.title)
                if (entry.fragment && scrollToFragment(entry.fragment, () => flushProgressRef.current())) {
                  return
                }
                restoreScrollRatio(0)
                flushProgress()
                return
              }
              setActiveFragment(entry.fragment)
              void loadSpine(entry.spineIndex, { scrollRatio: 0, fragment: entry.fragment })
            }}
            onClose={() => setTocOpen(false)}
          />
        </Suspense>
      )}

      {/* 阅读内排版与纸墨面板 */}
      {sheetMounted && (
        <Suspense fallback={null}>
          <ReaderSettingsSheet
            open={sheetOpen}
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            onResetReveals={resetAllReveals}
            onClose={() => setSheetOpen(false)}
          />
        </Suspense>
      )}

      {shownAssistant !== null && (
        <Suspense fallback={null}>
          <ReadingAssistant open={assistantProgress !== null} progress={shownAssistant} vertical={isVertical}
            onSeek={(ratio) => { restoreScrollRatio(ratio); flushProgress() }}
            onClose={() => setAssistantProgress(null)}
            onLookup={(char) => {
              setAssistantProgress(null)
              const paragraphs = Array.from(contentRef.current?.querySelectorAll<HTMLElement>('[data-pi]') ?? [])
              const paragraph = paragraphs.find((para) => (para.textContent ?? '').includes(char))
              openCharacter({ char, paraIndex: paragraph ? Number(paragraph.dataset.pi) : -1,
                charOffset: paragraph ? Array.from(paragraph.textContent ?? '').indexOf(char) : 0 })
            }} />
        </Suspense>
      )}

      {/* 长按单字米字格多体对比浮层 */}
      {shownImage && <ReaderImage open={Boolean(imagePreview)} source={shownImage} onClose={() => setImagePreview(null)} />}
      {shownOverlay && (
        <Suspense fallback={null}>
          <CharZoomOverlay
            open={Boolean(overlay)}
            char={shownOverlay.char}
            cursiveSource={settings.cursiveSource}
            collected={overlayCollected}
            pending={collectPending}
            canCollect={shownOverlay.paraIndex >= 0 || overlayCollected}
            collectionReadFailed={collectionReadFailed}
            error={collectError}
            onToggleCollect={toggleOverlayCollect}
            onClose={closeOverlay}
          />
        </Suspense>
      )}
    </div>
  )
}
