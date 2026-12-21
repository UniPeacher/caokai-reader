import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CollectionEntry } from '../types'
import { addCollection, listCollection, removeCollection } from '../db'
import { ensureWenKaiFont } from '../fonts'
import { Toast } from '../components/Toast'

interface Props {
  cursiveClass: string
  onJump: (entry: CollectionEntry) => void
  onBrowse: () => void
}

function formatDate(timestamp: number): string {
  const date = new Date(timestamp)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}.${month}.${day}`
}

const entryKey = (entry: Pick<CollectionEntry, 'char' | 'bookId'>) => `${entry.bookId}:${entry.char}`

export function CollectionView({ cursiveClass, onJump, onBrowse }: Props) {
  const [entries, setEntries] = useState<CollectionEntry[]>([])
  const [selectedBookId, setSelectedBookId] = useState('all')
  const [quizMode, setQuizMode] = useState(false)
  const [revealedKeys, setRevealedKeys] = useState<Set<string>>(() => new Set())
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [reloadToken, setReloadToken] = useState(0)
  const [toast, setToast] = useState<string | null>(null)
  const [toastTone, setToastTone] = useState<'info' | 'success' | 'error'>('info')
  const [removed, setRemoved] = useState<CollectionEntry | null>(null)
  const entriesRef = useRef(entries)
  entriesRef.current = entries
  // 串行化所有写操作，避免并发移除/撤销时用过期快照互相覆盖。
  const writeQueueRef = useRef<Promise<void>>(Promise.resolve())
  const showToast = useCallback((message: string, tone: 'info' | 'success' | 'error' = 'info', undoable = false) => {
    setToastTone(tone)
    if (!undoable) setRemoved(null)
    setToast(message)
  }, [])

  useEffect(() => {
    void ensureWenKaiFont()
  }, [])

  useEffect(() => {
    let active = true
    setLoading(true)
    setLoadFailed(false)
    void listCollection()
      .then((list) => {
        if (active) setEntries(list)
      })
      .catch(() => {
        if (active) {
          setLoadFailed(true)
          showToast('生字本读取失败，请稍后重试', 'error')
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [reloadToken, showToast])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => {
      setToast(null)
      setRemoved(null)
    }, 4200)
    return () => window.clearTimeout(timer)
  }, [toast])

  const bookFilters = useMemo(() => {
    const map = new Map<string, string>()
    for (const entry of entries) {
      if (!map.has(entry.bookId)) map.set(entry.bookId, entry.bookTitle)
    }
    return Array.from(map.entries()).map(([id, title]) => ({ id, title }))
  }, [entries])

  useEffect(() => {
    if (selectedBookId !== 'all' && !bookFilters.some((book) => book.id === selectedBookId)) {
      setSelectedBookId('all')
    }
  }, [bookFilters, selectedBookId])

  // 移除条目后同步清理自测揭晓状态，避免重新加入时直接显示楷书。
  useEffect(() => {
    const alive = new Set(entries.map(entryKey))
    setRevealedKeys((previous) => {
      let changed = false
      const next = new Set<string>()
      for (const key of previous) {
        if (alive.has(key)) next.add(key)
        else changed = true
      }
      return changed ? next : previous
    })
  }, [entries])

  const filtered = useMemo(() => {
    if (selectedBookId === 'all') return entries
    return entries.filter((entry) => entry.bookId === selectedBookId)
  }, [entries, selectedBookId])

  const revealedCount = useMemo(
    () => filtered.filter((entry) => revealedKeys.has(entryKey(entry))).length,
    [filtered, revealedKeys],
  )

  const toggleReveal = (key: string) => {
    setRevealedKeys((previous) => {
      const next = new Set(previous)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const handleToggleQuiz = () => {
    setQuizMode((current) => {
      const next = !current
      if (next) setRevealedKeys(new Set())
      return next
    })
  }

  const enqueueWrite = useCallback((task: () => Promise<void>) => {
    const run = writeQueueRef.current.then(task, task)
    writeQueueRef.current = run.catch(() => undefined)
    return run
  }, [])

  const handleRemove = (entry: CollectionEntry) => {
    const key = entryKey(entry)
    // 乐观更新：只移除目标条目，失败时也只把该条目放回原位。
    setEntries((current) => current.filter((item) => entryKey(item) !== key))
    setRemoved(null)
    void enqueueWrite(async () => {
      try {
        await removeCollection(entry.char, entry.bookId)
        setRemoved(entry)
        showToast(`已移除「${entry.char}」`, 'info', true)
      } catch {
        setEntries((current) => {
          if (current.some((item) => entryKey(item) === key)) return current
          return [entry, ...current].sort((a, b) => b.createdAt - a.createdAt)
        })
        showToast('移除失败，已恢复该字', 'error')
      }
    })
  }

  const handleUndo = () => {
    const target = removed
    if (!target) return
    setRemoved(null)
    void enqueueWrite(async () => {
      // 若在排队期间目标已被恢复（例如快速重复点击撤销），直接跳过。
      if (entriesRef.current.some((item) => entryKey(item) === entryKey(target))) return
      try {
        await addCollection(target)
        setEntries((current) => {
          const rest = current.filter((item) => entryKey(item) !== entryKey(target))
          return [target, ...rest].sort((a, b) => b.createdAt - a.createdAt)
        })
        showToast(`已恢复「${target.char}」`, 'success')
      } catch {
        showToast('恢复失败，请稍后重试', 'error')
      }
    })
  }

  return (
    <section className={`collection-page ${cursiveClass}`}>
      <Toast
        message={toast}
        tone={toastTone}
        actionLabel={removed ? '撤销' : undefined}
        onAction={removed ? handleUndo : undefined}
      />

      <header className="page-header">
        <div>
          <div className="brand-line">
            <span className="brand-seal">字帖</span>
            <span className="brand-note">日积一字 · 渐识草法</span>
          </div>
          <h1 className="page-title">
            生字本 {entries.length > 0 && <span className="title-count">{entries.length} 字</span>}
          </h1>
          <p className="page-subtitle">阅中长按收录难字，随时覆楷自测巩固草法</p>
        </div>
        {entries.length > 0 && (
          <button
            type="button"
            className={quizMode ? 'quiz-toggle active' : 'quiz-toggle'}
            aria-pressed={quizMode}
            onClick={handleToggleQuiz}
          >
            {quizMode ? '退出自测' : '认读自测'}
          </button>
        )}
      </header>

      {bookFilters.length > 1 && (
        <div className="filter-bar" role="group" aria-label="按书籍筛选">
          <button
            type="button"
            aria-pressed={selectedBookId === 'all'}
            className={selectedBookId === 'all' ? 'filter-chip active' : 'filter-chip'}
            onClick={() => setSelectedBookId('all')}
          >
            全部（{entries.length}）
          </button>
          {bookFilters.map((book) => (
            <button
              key={book.id}
              type="button"
              aria-pressed={selectedBookId === book.id}
              className={selectedBookId === book.id ? 'filter-chip active' : 'filter-chip'}
              onClick={() => setSelectedBookId(book.id)}
            >
              {book.title.length > 10 ? `${book.title.slice(0, 10)}…` : book.title}
            </button>
          ))}
        </div>
      )}

      {quizMode && filtered.length > 0 && (
        <div className="quiz-progress" role="status">
          <span>本轮已识 {revealedCount} / {filtered.length} 字</span>
          <div className="quiz-progress-bar">
            <div style={{ width: `${(revealedCount / filtered.length) * 100}%` }} />
          </div>
        </div>
      )}

      {loading ? (
        <div className="collection-grid" aria-label="正在读取生字本">
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index} className="collection-card skeleton-card">
              <div className="skeleton-cover" />
              <div className="skeleton-line" />
            </div>
          ))}
        </div>
      ) : loadFailed ? (
        <div className="empty-state collection-empty" role="alert">
          <div className="empty-seal">误</div>
          <h2>生字本暂时无法读取</h2>
          <p>本机数据可能正被其他页面占用，请稍后重试。</p>
          <button type="button" className="btn-primary" onClick={() => setReloadToken((token) => token + 1)}>
            重新读取
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="empty-state collection-empty">
          <div className="empty-seal">帖</div>
          <h2>{entries.length === 0 ? '还没有收录生字' : '这本书暂无生字'}</h2>
          <p>阅读时在难认草字上长按半秒，即可放大对比并收进此处。</p>
          <button type="button" className="btn-primary" onClick={onBrowse}>
            去书架选一本书
          </button>
        </div>
      ) : (
        <div className="collection-grid">
          {filtered.map((entry) => {
            const key = entryKey(entry)
            const hidden = quizMode && !revealedKeys.has(key)
            return (
              <article key={key} className="collection-card">
                <div className="collection-pair">
                  <div className="mizige-box">
                    <span className="mizige-char">{entry.char}</span>
                    <span className="mizige-label">草书</span>
                  </div>
                  {hidden ? (
                    <button
                      type="button"
                      className="collection-kai-hidden"
                      aria-label="揭晓楷书"
                      onClick={() => toggleReveal(key)}
                    >
                      <span className="seal-badge">默识</span>
                      <span>点按揭晓</span>
                    </button>
                  ) : quizMode ? (
                    <button
                      type="button"
                      className="mizige-box char-kai collection-kai-revealed"
                      aria-label={`${entry.char}的楷书，点按收起`}
                      onClick={() => toggleReveal(key)}
                    >
                      <span className="mizige-char char-kai">{entry.char}</span>
                      <span className="mizige-label">楷书</span>
                    </button>
                  ) : (
                    <div className="mizige-box char-kai collection-kai-revealed">
                      <span className="mizige-char char-kai">{entry.char}</span>
                      <span className="mizige-label">楷书</span>
                    </div>
                  )}
                </div>

                <div className="collection-meta">
                  <div className="collection-book" title={entry.bookTitle}>《{entry.bookTitle}》</div>
                  <div>
                    {entry.chapterTitle || `第 ${entry.spineIndex + 1} 节`} · {formatDate(entry.createdAt)}
                  </div>
                </div>

                <div className="collection-actions">
                  <button type="button" className="btn-ghost" onClick={() => onJump(entry)}>
                    回原文
                  </button>
                  <button type="button" className="btn-text-danger" onClick={() => handleRemove(entry)}>
                    移除
                  </button>
                </div>
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}
