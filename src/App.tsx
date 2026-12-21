import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import type { CollectionEntry, JumpTarget, Settings } from './types'
import { DEFAULT_SETTINGS, getCustomFontBlob, getSettings, getSettingsSync, saveSettings } from './db'
import {
  BUILTIN_FONTS,
  ensureFontBySlug,
  ensureWenKaiFont,
  getFontOpticalScale,
  loadCustomFont,
  warmCoreFontSlices,
} from './fonts'
import { preloadBooks } from './preload'
import { useHistoryBack } from './historyBack'
import { Toast } from './components/Toast'
import { ShelfView } from './views/ShelfView'
import type { ShelfControls } from './views/ShelfView'

// 非首屏视图按需加载，避免把阅读器、设置页和其依赖全部打进首屏包。
const CollectionView = lazy(() =>
  import('./views/CollectionView').then((m) => ({ default: m.CollectionView })),
)
const SettingsView = lazy(() =>
  import('./views/SettingsView').then((m) => ({ default: m.SettingsView })),
)
const loadReaderView = () =>
  import('./reader/ReaderView').then((m) => ({ default: m.ReaderView }))
const ReaderView = lazy(loadReaderView)

type Tab = 'shelf' | 'collection' | 'settings'
type ResolvedTheme = 'light' | 'sepia' | 'jade' | 'dark'

const THEME_COLORS: Record<ResolvedTheme, string> = {
  light: '#f5efe4',
  sepia: '#ebe1cb',
  jade: '#e5ece4',
  dark: '#14110f',
}

const TAB_HASH: Record<Tab, string> = {
  shelf: '#/shelf',
  collection: '#/collection',
  settings: '#/settings',
}

function tabFromHash(hash: string): Tab | null {
  if (hash === '#/collection') return 'collection'
  if (hash === '#/settings') return 'settings'
  if (hash === '#/shelf' || hash === '#/' || hash === '#') return 'shelf'
  return null
}

function updateThemeColorMeta(color: string): void {
  const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')
  if (metas.length > 0) {
    metas.forEach((meta, index) => {
      if (index === 0) {
        meta.removeAttribute('media')
        meta.content = color
      } else {
        meta.remove()
      }
    })
    return
  }
  const meta = document.createElement('meta')
  meta.name = 'theme-color'
  meta.content = color
  document.head.appendChild(meta)
}

function LazyFallback() {
  return (
    <div className="boot" role="status" aria-live="polite">
      <span className="seal-badge">草楷</span>
      <span className="boot-text">展卷中…</span>
    </div>
  )
}

function ShelfIcon() {
  return (
    <svg
      className="tab-icon"
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 4.5A2.5 2.5 0 0 1 7.5 2H19v18H7.5A2.5 2.5 0 0 0 5 22V4.5Z" />
      <path d="M5 19.5A2.5 2.5 0 0 1 7.5 17H19" />
      <path d="M12 6.5v5.5" />
    </svg>
  )
}

function CollectionIcon() {
  return (
    <svg
      className="tab-icon"
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="4" y="4" width="16" height="16" rx="3" />
      <path d="M12 4v16" />
      <path d="M4 12h16" />
    </svg>
  )
}

function SettingsIcon() {
  return (
    <svg
      className="tab-icon"
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 7h10" />
      <path d="M18 7h2" />
      <circle cx="16" cy="7" r="2" />
      <path d="M4 12h3" />
      <path d="M11 12h9" />
      <circle cx="9" cy="12" r="2" />
      <path d="M4 17h11" />
      <path d="M19 17h1" />
      <circle cx="17" cy="17" r="2" />
    </svg>
  )
}

export default function App() {
  const [settings, setSettings] = useState<Settings>(() => getSettingsSync())
  const [settingsSaveFailed, setSettingsSaveFailed] = useState(false)
  const [tab, setTab] = useState<Tab>(() => (typeof window !== 'undefined' ? tabFromHash(window.location.hash) ?? 'shelf' : 'shelf'))
  // 一旦访问过的标签页保持挂载（隐藏而不卸载），切换标签不丢失滚动位置、筛选与自测状态。
  const [visitedTabs, setVisitedTabs] = useState<Set<Tab>>(() => new Set<Tab>([tab]))
  const readerOpenRef = useRef(false)
  const [scrollRestoreTick, setScrollRestoreTick] = useState(0)
  const [activeBookId, setActiveBookId] = useState<string | null>(null)
  const [jumpTarget, setJumpTarget] = useState<JumpTarget | null>(null)
  const [readerKey, setReaderKey] = useState(0)
  const [shelfControls, setShelfControls] = useState<ShelfControls>({ query: '', scope: 'all', sort: 'recent' })
  const tabRef = useRef<Tab>(tab)
  tabRef.current = tab
  const tabScrollRef = useRef<Record<Tab, number>>({ shelf: 0, collection: 0, settings: 0 })
  const updateShelfControls = useCallback((patch: Partial<ShelfControls>) => {
    setShelfControls((current) => ({ ...current, ...patch }))
  }, [])

  const mainRef = useRef<HTMLElement | null>(null)
  const settingsRef = useRef<Settings | null>(settings)
  const pendingSaveRef = useRef<{ timer: number; latest: Settings } | null>(null)

  const persistSettings = useCallback((value: Settings) => {
    void saveSettings(value).then(() => setSettingsSaveFailed(false)).catch(() => setSettingsSaveFailed(true))
  }, [])

  const flushSettings = useCallback(() => {
    const pending = pendingSaveRef.current
    if (!pending) return
    window.clearTimeout(pending.timer)
    pendingSaveRef.current = null
    persistSettings(pending.latest)
  }, [persistSettings])

  useEffect(() => {
    let active = true
    void getSettings()
      .then((loaded) => {
        if (active) {
          settingsRef.current = loaded
          setSettings(loaded)
        }
      })
      .catch(() => {
        if (active) {
          settingsRef.current = { ...DEFAULT_SETTINGS }
          setSettings({ ...DEFAULT_SETTINGS })
        }
      })
    void preloadBooks().catch(() => { /* ShelfView provides the retry action. */ })
    // 首屏渲染后在浏览器空闲期静默预热阅读器代码包，点击书籍时 0ms 切入。
    const warm = () => {
      void loadReaderView()
        .then(() => ensureWenKaiFont())
        .catch(() => undefined)
      const cur = settingsRef.current
      if (cur && cur.cursiveSource !== 'custom' && cur.cursiveSource !== 'system') {
        const def = BUILTIN_FONTS.find((f) => f.key === cur.cursiveSource)
        if (def) warmCoreFontSlices(def.slug)
      }
    }
    const idle = typeof window.requestIdleCallback === 'function'
    const warmTimer = idle
      ? window.requestIdleCallback(warm, { timeout: 1500 })
      : window.setTimeout(warm, 600)
    return () => {
      active = false
      if (idle) window.cancelIdleCallback(warmTimer)
      else window.clearTimeout(warmTimer)
    }
  }, [])

  useEffect(() => {
    window.addEventListener('pagehide', flushSettings)
    return () => {
      window.removeEventListener('pagehide', flushSettings)
      flushSettings()
    }
  }, [flushSettings])


  // 切换标签：保留上一标签的滚动位置，新标签恢复其上次位置（未访问过则回到顶部）。
  const switchTab = useCallback((next: Tab, keepScroll: boolean) => {
    // 切标签时记录当前标签滚动位置。
    if (keepScroll && !readerOpenRef.current) tabScrollRef.current[tabRef.current] = window.scrollY
    const previous = tabRef.current
    if (next === previous) return
    tabRef.current = next
    if (keepScroll) tabScrollRef.current[previous] = window.scrollY
    setVisitedTabs((current) => (current.has(next) ? current : new Set(current).add(next)))
    setTab(next)
    if (keepScroll) {
      const target = tabScrollRef.current[next]
      window.requestAnimationFrame(() => {
        // 仅当用户在此期间没有继续滚动/进入阅读器时才恢复位置。
        if (!readerOpenRef.current) window.scrollTo({ top: target, behavior: 'instant' as ScrollBehavior })
      })
    } else {
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
      window.requestAnimationFrame(() => {
        const heading = mainRef.current?.querySelector<HTMLElement>('h1')
        if (!heading) return
        heading.setAttribute('tabindex', '-1')
        heading.focus({ preventScroll: true })
      })
    }
  }, [])

  // 浏览器/系统返回键：书架 → 生字/设置 的标签切换写入历史，返回时回到上一个标签而非退出应用。
  useEffect(() => {
    const syncTabFromUrl = () => {
      if (readerOpenRef.current) return
      const next = tabFromHash(window.location.hash)
      if (next) switchTab(next, true)
      else if (!window.history.state?.__crTab) switchTab('shelf', true)
    }
    window.addEventListener('hashchange', syncTabFromUrl)
    window.addEventListener('popstate', syncTabFromUrl)
    return () => {
      window.removeEventListener('hashchange', syncTabFromUrl)
      window.removeEventListener('popstate', syncTabFromUrl)
    }
  }, [switchTab])

  // 从阅读器返回书架 / 生字本时恢复进入前的滚动位置（等隐藏的标签面板重新显示后再恢复）。
  useEffect(() => {
    if (activeBookId || scrollRestoreTick === 0) return
    const target = tabScrollRef.current[tabRef.current]
    const frame = window.requestAnimationFrame(() => {
      if (!readerOpenRef.current) window.scrollTo({ top: target, behavior: 'instant' as ScrollBehavior })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [activeBookId, scrollRestoreTick])

  // 主题与浏览器状态栏颜色同步
  useEffect(() => {
    if (!settings) return
    const root = document.documentElement
    const mq = window.matchMedia('(prefers-color-scheme: dark)')

    const applyTheme = () => {
      const resolved: ResolvedTheme =
        settings.theme === 'auto' ? (mq.matches ? 'dark' : 'light') : settings.theme
      root.dataset.theme = resolved
      try {
        localStorage.setItem('cr_theme', resolved)
      } catch {
        // 隐私模式下 localStorage 可能不可用，不影响主题切换。
      }
      window.AndroidReader?.onThemeChanged?.(resolved, THEME_COLORS[resolved])
      updateThemeColorMeta(THEME_COLORS[resolved])
    }

    applyTheme()
    if (settings.theme !== 'auto') return
    mq.addEventListener('change', applyTheme)
    return () => mq.removeEventListener('change', applyTheme)
  }, [settings?.theme])

  // 只有进入生字本/阅读器才加载草书字体；书架首屏不拉字体 CSS 与分片。
  useEffect(() => {
    if (!settings || (tab !== 'collection' && !activeBookId)) return
    let cancelled = false
    const root = document.documentElement
    const src = settings.cursiveSource

    if (src === 'custom') {
      root.style.setProperty('--cursive-scale', '1')
      void getCustomFontBlob()
        .then((blob) => {
          if (cancelled || !blob) return
          return loadCustomFont(blob)
        })
        .catch((e) => console.error('自定义字体加载失败', e))
      return () => {
        cancelled = true
      }
    }

    if (src === 'system') {
      root.style.setProperty('--cursive-scale', '1')
      return
    }

    const def = BUILTIN_FONTS.find((f) => f.key === src)
    if (def) {
      root.style.setProperty('--cursive-scale', String(getFontOpticalScale(def.slug)))
      void ensureFontBySlug(def.slug).catch((e) =>
        console.error('内置草书字体加载失败', e),
      )
    } else {
      root.style.setProperty('--cursive-scale', '1')
    }

    return () => {
      cancelled = true
    }
  }, [settings?.cursiveSource, settings?.hasCustomFont, tab, activeBookId])

  const updateSettings = useCallback((patch: Partial<Settings>) => {
    const previous = settingsRef.current
    if (!previous) return
    const next = { ...previous, ...patch }
    settingsRef.current = next
    setSettings(next)
    if (pendingSaveRef.current) {
      window.clearTimeout(pendingSaveRef.current.timer)
    }
    const timer = window.setTimeout(() => {
      const pending = pendingSaveRef.current
      pendingSaveRef.current = null
      if (pending) persistSettings(pending.latest)
    }, 220)
    pendingSaveRef.current = { timer, latest: next }
  }, [persistSettings])

  const navigateTab = useCallback((nextTab: Tab) => {
    if (nextTab === tabRef.current) {
      window.scrollTo({ top: 0, behavior: 'smooth' })
      return
    }
    if (nextTab === 'shelf') {
      // 回到书架时回退掉生字/设置的历史记录，保持标签与历史一一对应。
      if (window.history.state?.__crTab) {
        try {
          window.history.back()
        } catch {
          switchTab(nextTab, true)
        }
      } else {
        try { window.history.replaceState({ ...(window.history.state ?? {}), __crTab: false }, '', TAB_HASH.shelf) } catch { /* ignore */ }
        switchTab(nextTab, true)
      }
    } else {
      // 非书架标签间切换复用同一条历史槽位，保证点「书架」或按系统返回键都能一步回到书架。
      try {
        if (window.history.state?.__crTab) {
          window.history.replaceState({ ...(window.history.state ?? {}), __crTab: true }, '', TAB_HASH[nextTab])
        } else {
          window.history.pushState({ ...(window.history.state ?? {}), __crTab: true }, '', TAB_HASH[nextTab])
        }
      } catch { /* ignore */ }
      switchTab(nextTab, true)
    }
  }, [switchTab])

  const openReader = useCallback((bookId: string) => {
    tabScrollRef.current[tabRef.current] = window.scrollY
    readerOpenRef.current = true
    setActiveBookId(bookId)
    setJumpTarget(null)
    setReaderKey((k) => k + 1)
  }, [])
  const [externalNotice, setExternalNotice] = useState<string | null>(null)
  useEffect(() => {
    window.AndroidReader?.setKeepScreenOn?.(Boolean(settings.keepScreenOn))
  }, [settings.keepScreenOn])

  useEffect(() => {
    if (!externalNotice) return
    const timer = window.setTimeout(() => setExternalNotice(null), 3500)
    return () => window.clearTimeout(timer)
  }, [externalNotice])

  useEffect(() => {
    const receive = async (url: string, filename: string) => {
      try {
        const response = await fetch(url)
        if (!response.ok) throw new Error('无法读取外部文件')
        const file = new File([await response.blob()], filename || 'imported.epub', { type: 'application/epub+zip' })
        const { importLocalBook } = await import('./importBook')
        const meta = await importLocalBook(file)
        window.dispatchEvent(new Event('caokai-library-changed'))
        setExternalNotice(`已导入《${meta.title}》`)
        openReader(meta.id)
      } catch (error) {
        setExternalNotice(`外部 EPUB 导入失败：${error instanceof Error ? error.message : '请检查文件格式'}`)
      }
    }
    const listener = (event: Event) => {
      const { url, filename } = (event as CustomEvent<ExternalEpub>).detail
      void receive(url, filename)
    }
    window.__caokaiImportExternalEpub = receive
    window.addEventListener('caokai-external-epub', listener)
    for (const item of window.__caokaiPendingExternalEpub?.splice(0) ?? []) void receive(item.url, item.filename)
    return () => {
      delete window.__caokaiImportExternalEpub
      window.removeEventListener('caokai-external-epub', listener)
    }
  }, [openReader])


  const jumpToEntry = useCallback((entry: CollectionEntry) => {
    tabScrollRef.current[tabRef.current] = window.scrollY
    readerOpenRef.current = true
    setActiveBookId(entry.bookId)
    setJumpTarget({
      spineIndex: entry.spineIndex,
      paraIndex: entry.paraIndex,
      charOffset: entry.charOffset,
      highlight: true,
    })
    setReaderKey((k) => k + 1)
  }, [])

  const closeReader = useCallback(() => {
    readerOpenRef.current = false
    setActiveBookId(null)
    setJumpTarget(null)
    setScrollRestoreTick((tick) => tick + 1)
  }, [])

  // Android 返回键在阅读器中退出到书架（弹层由各自的 ModalShell 优先拦截）。
  useHistoryBack(Boolean(activeBookId), closeReader)

  if (!settings) {
    return (
      <div className="boot">
        <span className="seal-badge">草楷</span>
        <span className="boot-text">展卷中…</span>
      </div>
    )
  }

  const cursiveClass = `cursive-${settings.cursiveSource}`
  const saveNotice = settingsSaveFailed ? (
    <Toast
      message="阅读设置未能保存"
      actionLabel="重试保存"
      onAction={() => { if (settingsRef.current) persistSettings(settingsRef.current) }}
      tone="error"
    />
  ) : null

  if (activeBookId) {
    return (
      <div className={`app-shell ${cursiveClass}`}>
        {saveNotice}<Toast message={externalNotice} />
        <Suspense fallback={<LazyFallback />}>
          <ReaderView
            key={readerKey}
            bookId={activeBookId}
            jumpTarget={jumpTarget}
            settings={settings}
            onUpdateSettings={updateSettings}
            onBack={closeReader}
          />
        </Suspense>
      </div>
    )
  }

  return (
    <div className={`app-shell ${cursiveClass}`}>
      {saveNotice}<Toast message={externalNotice} />
      <main className="app-main" ref={mainRef}>
        <div className="tab-panel" hidden={tab !== 'shelf'} aria-hidden={tab !== 'shelf'}>
          <ShelfView onOpenBook={openReader} controls={shelfControls} onControlsChange={updateShelfControls} />
        </div>
        {visitedTabs.has('collection') && (
          <div className="tab-panel" hidden={tab !== 'collection'} aria-hidden={tab !== 'collection'}>
            <Suspense fallback={<LazyFallback />}>
              <CollectionView
                cursiveClass={cursiveClass}
                onJump={(entry: CollectionEntry) => jumpToEntry(entry)}
                onBrowse={() => navigateTab('shelf')}
              />
            </Suspense>
          </div>
        )}
        {visitedTabs.has('settings') && (
          <div className="tab-panel" hidden={tab !== 'settings'} aria-hidden={tab !== 'settings'}>
            <Suspense fallback={<LazyFallback />}>
              <SettingsView settings={settings} onChange={updateSettings} />
            </Suspense>
          </div>
        )}
      </main>
      <nav className="tabbar" aria-label="主导航">
        <button
          type="button"
          className={tab === 'shelf' ? 'tab-btn active' : 'tab-btn'}
          aria-current={tab === 'shelf' ? 'page' : undefined}
          onClick={() => navigateTab('shelf')}
        >
          <ShelfIcon />
          <span className="tab-label">书架</span>
        </button>
        <button
          type="button"
          className={tab === 'collection' ? 'tab-btn active' : 'tab-btn'}
          aria-current={tab === 'collection' ? 'page' : undefined}
          onClick={() => navigateTab('collection')}
        >
          <CollectionIcon />
          <span className="tab-label">生字</span>
        </button>
        <button
          type="button"
          className={tab === 'settings' ? 'tab-btn active' : 'tab-btn'}
          aria-current={tab === 'settings' ? 'page' : undefined}
          onClick={() => navigateTab('settings')}
        >
          <SettingsIcon />
          <span className="tab-label">设置</span>
        </button>
      </nav>
    </div>
  )
}
