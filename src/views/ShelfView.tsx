import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { BookMeta } from '../types'
import { deleteBook } from '../db'
import { loadBooks, loadBooksSnapshot } from '../library'
import { BookCover } from '../components/BookCover'
import { ModalShell } from '../components/ModalShell'
import { Toast } from '../components/Toast'
import { CloseIcon, MoreIcon, PlusIcon } from '../components/icons'

interface Props {
  onOpenBook: (bookId: string) => void
  controls: ShelfControls
  onControlsChange: (patch: Partial<ShelfControls>) => void
}

export interface ShelfControls {
  query: string
  scope: 'all' | 'local' | 'builtin'
  sort: 'recent' | 'title'
}

const titleCollator = new Intl.Collator('zh-CN')

function progressPercent(book: BookMeta): number {
  if (!book.spineCount || book.lastSpine === undefined) return 0
  const base = book.lastSpine / Math.max(1, book.spineCount)
  const sub = (book.lastScrollRatio ?? 0) / Math.max(1, book.spineCount)
  return Math.min(100, Math.max(0, Math.round((base + sub) * 100)))
}

export function ShelfView({ onOpenBook, controls, onControlsChange }: Props) {
  const initialSnapshot = useMemo(() => loadBooksSnapshot(), [])
  const [books, setBooks] = useState<BookMeta[]>([])
  const [builtinBooks, setBuiltinBooks] = useState<BookMeta[]>(() => initialSnapshot.builtinBooks)
  const [importing, setImporting] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<BookMeta | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [loadingBooks, setLoadingBooks] = useState(() => !initialSnapshot.hasSnapshot)
  const { query, sort } = controls
  const hasLocal = books.length > 0
  const hasBuiltin = builtinBooks.length > 0
  const scope = hasLocal && hasBuiltin ? controls.scope : hasLocal ? 'local' : 'builtin'
  const setQuery = (query: string) => onControlsChange({ query })
  const setScope = (scope: ShelfControls['scope']) => onControlsChange({ scope })
  const setSort = (sort: ShelfControls['sort']) => onControlsChange({ sort })
  const [layout, setLayout] = useState<'grid' | 'list'>(() => {
    try { return localStorage.getItem('cr_shelf_layout') === 'grid' ? 'grid' : 'list' }
    catch { return 'list' }
  })

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const refreshId = useRef(0)
  const lastRefreshAt = useRef(0)
  const mountedRef = useRef(true)
  const toastTimer = useRef<number | null>(null)

  const showToast = useCallback((message: string) => {
    setToast(message)
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => {
      if (mountedRef.current) setToast((current) => (current === message ? null : current))
    }, 2800)
  }, [])

  const refreshBooks = useCallback(async () => {
    const id = ++refreshId.current
    lastRefreshAt.current = Date.now()
    const isCurrent = () => mountedRef.current && id === refreshId.current
    const applyLibrary = (library: Awaited<ReturnType<typeof loadBooks>>) => {
      setBooks(library.localBooks)
      setBuiltinBooks(library.builtinBooks)
      setLoadingBooks(false)
    }
    try {
      const library = await loadBooks()
      if (isCurrent()) applyLibrary(library)
    } catch (error) {
      if (!isCurrent()) return
      setLoadingBooks(false)
      showToast(`书架加载失败：${error instanceof Error ? error.message : '请稍后重试'}`)
    }
  }, [showToast])

  useEffect(() => {
    mountedRef.current = true
    void refreshBooks()
    const onFocus = () => {
      if (Date.now() - lastRefreshAt.current > 15_000) {
        void refreshBooks()
      }
    }
    const onLibraryChanged = () => {
      void refreshBooks()
    }
    window.addEventListener('focus', onFocus)
    window.addEventListener('caokai-library-changed', onLibraryChanged)
    return () => {
      mountedRef.current = false
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('caokai-library-changed', onLibraryChanged)
    }
  }, [refreshBooks])

  const sortedBooks = useMemo(() => [...books].sort((a, b) => sort === 'title'
    ? titleCollator.compare(a.title, b.title)
    : (b.lastReadAt ?? b.addedAt) - (a.lastReadAt ?? a.addedAt)), [books, sort])
  const sortedBuiltin = useMemo(() => sort === 'title'
    ? [...builtinBooks].sort((a, b) => titleCollator.compare(a.title, b.title))
    : [...builtinBooks].sort((a, b) => (b.lastReadAt ?? b.addedAt) - (a.lastReadAt ?? a.addedAt)), [builtinBooks, sort])
  const term = query.trim().toLocaleLowerCase()
  const filteredBooks = useMemo(() => term
    ? sortedBooks.filter((book) => `${book.title} ${book.author}`.toLocaleLowerCase().includes(term))
    : sortedBooks, [sortedBooks, term])
  const filteredBuiltin = useMemo(() => term
    ? sortedBuiltin.filter((book) => `${book.title} ${book.author}`.toLocaleLowerCase().includes(term))
    : sortedBuiltin, [sortedBuiltin, term])
  const resultCount = (scope !== 'builtin' ? filteredBooks.length : 0) + (scope !== 'local' ? filteredBuiltin.length : 0)

  const heroBook = useMemo(() => {
    const visibleBooks = scope === 'builtin' ? builtinBooks : scope === 'local' ? books : [...builtinBooks, ...books]
    return visibleBooks.filter((book) => book.lastSpine !== undefined).reduce<BookMeta | null>((latest, book) =>
      !latest || (book.lastReadAt ?? 0) > (latest.lastReadAt ?? 0) ? book : latest, null)
  }, [books, builtinBooks, scope])


  const handleImportFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    const list = Array.from(files)
    let ok = 0
    for (let index = 0; index < list.length; index += 1) {
      const file = list[index]
      setImporting(`正在导入 ${index + 1}/${list.length} · ${file.name}`)
      try {
        const { importLocalBook } = await import('../importBook')
        await importLocalBook(file)
        ok += 1
      } catch (error) {
        showToast(`导入失败：${file.name}（${error instanceof Error ? error.message : '格式不支持'}）`)
      }
    }
    setImporting(null)
    if (fileInputRef.current) fileInputRef.current.value = ''
    if (ok > 0) {
      onControlsChange({ query: '', scope: 'all' })
      await refreshBooks()
      showToast(`已导入 ${ok} 本书`)
    }
  }

  const selectFile = () => fileInputRef.current?.click()

  const executeDelete = async () => {
    if (!confirmDelete || deleting) return
    const target = confirmDelete
    setDeleting(true)
    try {
      await deleteBook(target.id)
      const { forgetBook } = await import('../epub/workerClient')
      forgetBook(target.id)
      if (!mountedRef.current) return
      setConfirmDelete(null)
      await refreshBooks()
      showToast(`已移出《${target.title}》`)
    } catch (error) {
      if (mountedRef.current) showToast(`删除失败：${error instanceof Error ? error.message : '请稍后重试'}`)
    } finally {
      if (mountedRef.current) setDeleting(false)
    }
  }

  const heroProgress = heroBook ? progressPercent(heroBook) : 0
  const showFilters = hasLocal && hasBuiltin
  const showSkeleton = loadingBooks && books.length === 0 && builtinBooks.length === 0

  return (
    <section className={`shelf-page shelf-layout-${layout}`}>
      <Toast message={importing ?? toast} busy={Boolean(importing)} />

      <header className="page-header shelf-header">
        <div className="shelf-heading">
          <div className="brand-line">
            <span className="brand-seal">草楷</span>
            <span className="brand-note">以草入境 · 以楷释义</span>
          </div>
          <h1 className="page-title">我的书架</h1>
          <p className="page-subtitle">一卷在手，慢慢识草。</p>
        </div>
        <button
          type="button"
          className="btn-primary import-button"
          disabled={Boolean(importing)}
          onClick={selectFile}
        >
          <PlusIcon size={18} />
          导入 EPUB
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".epub,application/epub+zip"
          multiple
          hidden
          onChange={(event) => void handleImportFiles(event.target.files)}
        />
      </header>

      {heroBook && !query && (
        <article className="shelf-hero" aria-label="继续阅读">
          <button
            type="button"
            className="shelf-hero-open"
            onClick={() => onOpenBook(heroBook.id)}
            aria-label={`继续阅读《${heroBook.title}》`}
          >
            <div className="book-cover-wrap hero-cover">
              <BookCover key={heroBook.id} book={heroBook} />
            </div>
            <div className="shelf-hero-body">
              <div className="hero-kicker">
                <span className="seal-badge">接着上次读</span>
                <span className="hero-percent">全书 {heroProgress}%</span>
              </div>
              <div className="book-title hero-title">{heroBook.title}</div>
              <div className="book-author">
                {heroBook.author || '佚名'} ·{' '}
                {heroBook.lastSpine !== undefined
                  ? `读至第 ${heroBook.lastSpine + 1} / ${heroBook.spineCount} 节`
                  : `共 ${heroBook.spineCount} 节`}
              </div>
              <div
                className="book-progress-bar hero-progress"
                role="progressbar"
                aria-label="阅读进度"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={heroProgress}
              >
                <div className="book-progress-fill" style={{ width: `${heroProgress}%` }} />
              </div>
            </div>
          </button>
          <button
            type="button"
            className="btn-primary hero-continue"
            onClick={() => onOpenBook(heroBook.id)}
          >
            继续阅读 <span aria-hidden="true">›</span>
          </button>
        </article>
      )}

      {!showSkeleton && (
      <div className="shelf-tools" aria-label="查找与整理书籍">
        <div className="shelf-search">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4 4" /></svg>
          <input
            ref={searchInputRef}
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            aria-label="搜索书名或作者"
            placeholder="搜索书名或作者"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {query && (
            <button
              type="button"
              className="search-clear"
              aria-label="清空书籍搜索"
              onClick={() => { setQuery(''); searchInputRef.current?.focus() }}
            >
              <CloseIcon size={16} />
            </button>
          )}
        </div>
        <div className="shelf-organize">
          <label className="shelf-sort"><span className="sr-only">书籍排序</span><select value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}><option value="recent">最近阅读</option><option value="title">书名排序</option></select></label>
          <div className="layout-toggle" role="group" aria-label="书架布局">
            <button type="button" aria-label="列表布局" aria-pressed={layout === 'list'} onClick={() => { setLayout('list'); try { localStorage.setItem('cr_shelf_layout', 'list') } catch { /* optional preference */ } }}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M8 5h13M8 12h13M8 19h13M3 5h1M3 12h1M3 19h1" /></svg></button>
            <button type="button" aria-label="封面布局" aria-pressed={layout === 'grid'} onClick={() => { setLayout('grid'); try { localStorage.setItem('cr_shelf_layout', 'grid') } catch { /* optional preference */ } }}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></svg></button>
          </div>
        </div>
      </div>
      )}
      {showFilters && (
        <div className="shelf-filters" role="group" aria-label="书籍范围">
          {([{ value: 'all', label: '全部', count: books.length + builtinBooks.length }, { value: 'local', label: '我的藏书', count: books.length }, { value: 'builtin', label: '内置典籍', count: builtinBooks.length }] as const).map((item) => <button key={item.value} type="button" aria-pressed={scope === item.value} onClick={() => setScope(item.value)}>{item.label}<span>{item.count}</span></button>)}
        </div>
      )}
      {query && !showSkeleton && <p className="search-result-count" role="status">找到 {resultCount} 本相关书籍</p>}

      {showSkeleton ? (
        <section className="shelf-section" aria-label="正在读取书架">
          <div className="shelf-section-head">
            <div className="skeleton-title" />
          </div>
          <div className="book-grid" aria-hidden="true">
            {Array.from({ length: 4 }, (_, index) => (
              <div key={index} className="book-card skeleton-card">
                <div className="skeleton-cover" />
                <div className="skeleton-line" />
                <div className="skeleton-line short" />
              </div>
            ))}
          </div>
        </section>
      ) : (
        <>
          {scope !== 'builtin' && filteredBooks.length > 0 && (
            <section className="shelf-section" aria-labelledby="local-books-title">
              <div className="shelf-section-head">
                <h2 id="local-books-title" className="shelf-section-title">我的藏书</h2>
                <span className="section-count">{filteredBooks.length} 本 · 可离线阅读</span>
              </div>
              <div className="book-grid">
                {filteredBooks.map((book) => {
                  const percent = progressPercent(book)
                  return (
                    <article key={book.id} className="book-card local-book-card">
                      <button
                        type="button"
                        className="book-open-btn"
                        onClick={() => onOpenBook(book.id)}
                        aria-label={`打开《${book.title}》`}
                      >
                        <div className="book-cover-wrap">
                          <BookCover book={book} />
                          {percent > 0 && <span className="cover-progress">{percent}%</span>}
                        </div>
                        <div className="book-progress-bar" aria-hidden="true">
                          <div className="book-progress-fill" style={{ width: `${percent}%` }} />
                        </div>
                        <div className="book-meta">
                          <div className="book-title">{book.title}</div>
                          <div className="book-author">{book.author || '佚名'}</div>
                        </div>
                        <div className="book-foot">
                          <span>
                            {book.lastSpine !== undefined
                              ? `第 ${book.lastSpine + 1} / ${book.spineCount} 节`
                              : `${book.spineCount} 节 · 未读`}
                          </span>
                        </div>
                      </button>
                      <button
                        type="button"
                        className="book-delete-btn"
                        aria-label={`更多操作：移出《${book.title}》`}
                        onClick={() => setConfirmDelete(book)}
                      >
                        <MoreIcon size={20} />
                      </button>
                    </article>
                  )
                })}
              </div>
            </section>
          )}

          {!query && !hasLocal && !hasBuiltin && (
            <section className="welcome-card" aria-labelledby="welcome-title">
              <div className="welcome-copy">
                <span className="seal-badge">展卷从这里开始</span>
                <h2 id="welcome-title">带一本 EPUB，认一段草书</h2>
                <p>导入后即可点按段落切换楷书；遇到难字，长按即可对照诸家草体。</p>
              </div>
              <button type="button" className="btn-primary" onClick={selectFile}>
                导入第一本书
              </button>
            </section>
          )}

          {scope !== 'local' && filteredBuiltin.length > 0 && (
            <section className="shelf-section" aria-labelledby="builtin-books-title">
              <div className="shelf-section-head">
                <h2 id="builtin-books-title" className="shelf-section-title">内置典籍</h2>
                <span className="section-count">{filteredBuiltin.length} 本 · 公版典藏</span>
              </div>
              <div className="book-grid">
                {filteredBuiltin.map((item) => {
                  const percent = progressPercent(item)
                  return (
                    <article
                      key={item.id}
                      className="book-card catalog-card"
                    >
                      <button
                        type="button"
                        className="book-open-btn"
                        onClick={() => onOpenBook(item.id)}
                        aria-label={`打开《${item.title}》`}
                      >
                        <div className="book-cover-wrap">
                          <BookCover book={item} />
                          {percent > 0 && <span className="cover-progress">{percent}%</span>}
                        </div>
                        <div className="book-meta">
                          <div className="book-title">{item.title}</div>
                          <div className="book-author">{item.author || '佚名'}</div>
                        </div>
                        <div className="book-foot">
                          <span>{item.lastSpine === undefined ? `${item.spineCount} 节` : `第 ${item.lastSpine + 1} / ${item.spineCount} 节`}</span>
                          <span className="catalog-action">离线可读</span>
                        </div>
                      </button>
                    </article>
                  )
                })}
              </div>
            </section>
          )}

          {!loadingBooks && resultCount === 0 && (hasLocal || hasBuiltin || query) && (
            <div className="shelf-no-results" role="status">
              <h2>{query ? '没有找到这本书' : '这里暂时没有书'}</h2>
              <p>{query ? '试试更短的书名，或搜索作者。' : '可以导入自己的 EPUB，或看看内置典籍。'}</p>
              <button type="button" className="btn-ghost" onClick={() => { setQuery(''); onControlsChange({ scope: 'all' }) }}>查看全部书籍</button>
            </div>
          )}
        </>
      )}

      <ModalShell
        open={Boolean(confirmDelete)}
        onClose={() => {
          if (!deleting) setConfirmDelete(null)
        }}
        label="确认删除书籍"
        panelClassName="confirm-dialog"
        backdropClassName="modal-center"
      >
        <div className="dialog-icon" aria-hidden="true">移</div>
        <h3>移出书架？</h3>
        <p>
          《{confirmDelete?.title}》的本地副本和关联生字记录会一并清除。
        </p>
        <div className="confirm-actions">
          <button type="button" className="btn-ghost" disabled={deleting} onClick={() => setConfirmDelete(null)}>
            取消
          </button>
          <button type="button" className="btn-danger" disabled={deleting} onClick={() => void executeDelete()}>
            {deleting ? '正在移出…' : '确认移出'}
          </button>
        </div>
      </ModalShell>
    </section>
  )
}
