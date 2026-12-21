import { memo, useEffect, useMemo, useRef, useState } from 'react'
import type { TocEntry } from '../types'
import { ModalShell } from './ModalShell'
import { CloseIcon } from './icons'

interface Props {
  open: boolean
  toc: TocEntry[]
  spineTitles: string[]
  currentSpine: number
  activeFragment?: string
  onSelect: (entry: TocEntry) => void
  onClose: () => void
}

interface IndexedTocItem {
  entry: TocEntry
  order: number
}

export const TocDrawer = memo(function TocDrawer({
  open,
  toc,
  spineTitles,
  currentSpine,
  activeFragment,
  onSelect,
  onClose,
}: Props) {
  const [query, setQuery] = useState('')
  const activeRef = useRef<HTMLButtonElement | null>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)

  const items = useMemo<IndexedTocItem[]>(() => {
    const raw: TocEntry[] =
      toc.length > 0
        ? toc
        : spineTitles.map((title, index) => ({
            title: title || `第 ${index + 1} 章`,
            spineIndex: index,
          }))
    return raw.map((entry, idx) => ({ entry, order: idx + 1 }))
  }, [toc, spineTitles])

  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase()
    if (!normalized) return items
    return items.filter((item) => item.entry.title.toLowerCase().includes(normalized))
  }, [items, query])

  // 精准定位当前目录项：
  // 1. 优先匹配同一章节内的当前阅读锚点 activeFragment；
  // 2. 否则选当前章节的第一个条目（章首），避免误高亮章末最后一小节；
  // 3. 若当前 spine 不在目录中，回退到之前最接近的条目。
  const activeItem = useMemo<IndexedTocItem | undefined>(() => {
    if (activeFragment) {
      const exact = items.find(
        (item) => item.entry.spineIndex === currentSpine && item.entry.fragment === activeFragment,
      )
      if (exact) return exact
    }
    const firstInSpine = items.find((item) => item.entry.spineIndex === currentSpine)
    if (firstInSpine) return firstInSpine

    let fallback: IndexedTocItem | undefined
    for (const item of items) {
      if (item.entry.spineIndex < currentSpine) fallback = item
      else break
    }
    return fallback ?? items[0]
  }, [items, currentSpine, activeFragment])

  const indexWidth = items.length >= 100 ? 3 : 2

  // 仅在打开抽屉或搜索词变化时滚动定位；阅读位置更新（activeItem 变化）不应打断用户浏览目录。
  const listRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(() => {
      if (!query.trim()) activeRef.current?.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior })
      else listRef.current?.scrollTo({ top: 0 })
    }, 60)
    return () => window.clearTimeout(timer)
  }, [open, query])

  useEffect(() => {
    if (!open) setQuery('')
  }, [open])

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      label="目录"
      panelClassName="drawer"
      backdropClassName="modal-left"
      initialFocusSelector=".toc-item.current"
    >
      <div className="drawer-head">
        <div>
          <h3>目录</h3>
          <p className="drawer-subtitle">
            共 {items.length} 节 · 当前第 {activeItem?.order ?? currentSpine + 1} 节
          </p>
        </div>
        <button type="button" className="btn-icon" aria-label="关闭目录" onClick={onClose}>
          <CloseIcon size={20} />
        </button>
      </div>

      {items.length > 12 && (
        <div className="drawer-search-wrap">
          <input
            ref={searchRef}
            type="search"
            className="drawer-search"
            placeholder="搜索章节标题…"
            enterKeyHint="search"
            autoComplete="off"
            aria-label="搜索章节标题"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      )}

      <div ref={listRef} className="drawer-list" role="list">
        {filtered.length === 0 ? (
          <div className="drawer-empty">
            <span>未找到匹配章节</span>
            {query && <button type="button" className="btn-ghost" onClick={() => setQuery('')}>清空搜索</button>}
          </div>
        ) : (
          filtered.map((item) => {
            const isCurrent = item === activeItem
            const level = Math.max(0, Math.min(2, item.entry.level ?? 0))
            const cls = [
              'toc-item',
              `toc-level-${level}`,
              isCurrent ? 'current' : '',
            ]
              .filter(Boolean)
              .join(' ')
            return (
              <button
                key={`${item.entry.spineIndex}-${item.order}`}
                ref={isCurrent && !query.trim() ? activeRef : undefined}
                type="button"
                className={cls}
                aria-current={isCurrent ? 'location' : undefined}
                onClick={() => {
                  onSelect(item.entry)
                  onClose()
                }}
              >
                <span className="toc-item-index">
                  {String(item.order).padStart(indexWidth, '0')}
                </span>
                <span className="toc-item-title">{item.entry.title}</span>
                {isCurrent && <span className="toc-current-dot" aria-hidden="true" />}
              </button>
            )
          })
        )}
      </div>
    </ModalShell>
  )
})
