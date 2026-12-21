import { memo, useEffect, useMemo, useState } from 'react'
import {
  BUILTIN_FONTS,
  SIMPLIFIED_FONTS,
  ZHUAN_FONT,
  ensureCharFontLoaded,
  ensureWenKaiCharLoaded,
  fontSupportsChar,
  getFontOpticalScale,
  isCharFontReadySync,
  isFontMetaLoaded,
  isWenKaiCharReadySync,
  loadFontChunkIndex,
  loadFontMeta,
} from '../fonts'
import type { CursiveSource } from '../types'
import { toTraditionalKai } from '../reader/traditional'
import { ModalShell } from './ModalShell'
import { CloseIcon } from './icons'

interface Props {
  open: boolean
  char: string
  cursiveSource: CursiveSource
  collected: boolean
  pending: boolean
  canCollect?: boolean
  collectionReadFailed?: boolean
  error: string | null
  onToggleCollect: () => void
  onClose: () => void
}

export const CharZoomOverlay = memo(function CharZoomOverlay({
  open,
  char,
  cursiveSource,
  collected,
  pending,
  canCollect = true,
  collectionReadFailed = false,
  error,
  onToggleCollect,
  onClose,
}: Props) {
  const currentDef = BUILTIN_FONTS.find((font) => font.key === cursiveSource)
  // 再次打开新字时收起「诸家对照」，避免沿用上次展开状态。
  useEffect(() => {
    if (open) setShowAll(false)
  }, [open])
  useEffect(() => {
    if (!open) setShowAll(false)
  }, [char, open])
  const traditionalChar = useMemo(() => toTraditionalKai(char), [char])
  const currentKey = `${char}\0${cursiveSource}`
  const [metaReady, setMetaReady] = useState(() => isFontMetaLoaded())
  const [showAll, setShowAll] = useState(false)
  const [readinessKey, setReadinessKey] = useState(currentKey)
  const [currentReady, setCurrentReady] = useState(() => (
    isFontMetaLoaded() && (!currentDef || isCharFontReadySync(currentDef.slug, char))
  ))
  const [kaiReady, setKaiReady] = useState(() => isWenKaiCharReadySync(traditionalChar))
  const [zhuanReady, setZhuanReady] = useState(() => (
    isFontMetaLoaded() && isCharFontReadySync(ZHUAN_FONT.slug, char)
  ))
  const [compareReady, setCompareReady] = useState<Record<string, boolean>>(() => (
    Object.fromEntries(SIMPLIFIED_FONTS.map((font) => [
      font.slug,
      isFontMetaLoaded() && isCharFontReadySync(font.slug, char),
    ]))
  ))

  // Only glyphs that were pending when this character opened get a reveal transition.
  const initiallyPending = useMemo(() => {
    const pending = new Set<string>()
    if (currentDef && !(isFontMetaLoaded() && isCharFontReadySync(currentDef.slug, char))) {
      pending.add(`cursive:${currentDef.slug}`)
    }
    if (!isWenKaiCharReadySync(traditionalChar)) pending.add('kai')
    if (!(isFontMetaLoaded() && isCharFontReadySync(ZHUAN_FONT.slug, char))) pending.add('zhuan')
    for (const font of SIMPLIFIED_FONTS) {
      if (!(isFontMetaLoaded() && isCharFontReadySync(font.slug, char))) pending.add(`compare:${font.slug}`)
    }
    return pending
  }, [char, traditionalChar, currentDef?.slug])

  useEffect(() => {
    let active = true
    const metaLoaded = isFontMetaLoaded()
    setMetaReady(metaLoaded)
    setReadinessKey(currentKey)
    setCurrentReady(metaLoaded && (!currentDef || isCharFontReadySync(currentDef.slug, char)))
    setKaiReady(isWenKaiCharReadySync(traditionalChar))
    setZhuanReady(metaLoaded && isCharFontReadySync(ZHUAN_FONT.slug, char))
    setCompareReady(Object.fromEntries(SIMPLIFIED_FONTS.map((font) => [
      font.slug,
      metaLoaded && isCharFontReadySync(font.slug, char),
    ])))

    // Failed/offline loads must never leave a glyph slot blank indefinitely.
    const primarySafety = window.setTimeout(() => {
      if (!active) return
      setCurrentReady(true)
      setKaiReady(true)
      setZhuanReady(true)
    }, 1500)
    const compareSafety = window.setTimeout(() => {
      if (!active) return
      setCompareReady(Object.fromEntries(SIMPLIFIED_FONTS.map((font) => [font.slug, true])))
    }, 2600)

    void (async () => {
      const index = await loadFontChunkIndex()
      if (!active) return
      if (!Object.keys(index).length) await loadFontMeta()
      if (!active) return
      setMetaReady(true)

      // Priority 1: queue the three primary glyph boxes first for HTTP/2 stream priority.
      const primaryPromise = Promise.all([
        (async () => {
          if (currentDef && !isCharFontReadySync(currentDef.slug, char)) {
            await ensureCharFontLoaded(currentDef.slug, char)
          }
          if (active) setCurrentReady(true)
        })(),
        (async () => {
          if (!isWenKaiCharReadySync(traditionalChar)) {
            await ensureWenKaiCharLoaded(traditionalChar)
          }
          if (active) setKaiReady(true)
        })(),
        (async () => {
          if (!isCharFontReadySync(ZHUAN_FONT.slug, char)) {
            await ensureCharFontLoaded(ZHUAN_FONT.slug, char)
          }
          if (active) setZhuanReady(true)
        })(),
      ])

      // Priority 2: start all 7 comparison fonts immediately on mount (do not wait for expand).
      for (const font of SIMPLIFIED_FONTS) {
        void ensureCharFontLoaded(font.slug, char).then(() => {
          if (!active) return
          setCompareReady((previous) => (
            previous[font.slug] ? previous : { ...previous, [font.slug]: true }
          ))
        }).catch(() => undefined)
      }

      await primaryPromise
    })().catch(() => undefined)

    return () => {
      active = false
      window.clearTimeout(primarySafety)
      window.clearTimeout(compareSafety)
    }
  }, [char, traditionalChar, currentDef?.slug, currentKey])

  const readinessIsCurrent = readinessKey === currentKey
  const currentSupported = metaReady && currentDef ? fontSupportsChar(currentDef.slug, char) : null
  const zhuanSupported = metaReady ? fontSupportsChar(ZHUAN_FONT.slug, char) : null
  const currentReadyNow = readinessIsCurrent
    ? currentReady
    : metaReady && (!currentDef || isCharFontReadySync(currentDef.slug, char))
  const kaiReadyNow = readinessIsCurrent ? kaiReady : isWenKaiCharReadySync(traditionalChar)
  const zhuanReadyNow = readinessIsCurrent
    ? zhuanReady
    : metaReady && isCharFontReadySync(ZHUAN_FONT.slug, char)

  const glyphClassName = (
    base: string,
    key: string,
    ready: boolean,
    isMissing = false,
  ): string => {
    if (isMissing || !initiallyPending.has(key)) return base
    return ready ? `${base} glyph-ready` : `${base} glyph-pending`
  }
  const loadingClassName = (key: string, ready: boolean, isMissing = false): string => (
    initiallyPending.has(key) && !ready && !isMissing ? 'is-loading' : ''
  )

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      label={`单字精研：${char}`}
      panelClassName="zoom-sheet"
      backdropClassName="modal-bottom zoom-backdrop"
    >
      <div className="sheet-handle" aria-hidden="true" />
      <div className="zoom-head">
        <div>
          <h3>单字精研</h3>
          <p>观草法 · 识楷形 · 辨篆意</p>
        </div>
        <button type="button" className="btn-icon" aria-label="关闭单字精研" onClick={onClose}>
          <CloseIcon size={20} />
        </button>
      </div>

      <div className="zoom-body">
        <div className="zoom-triptych">
          <div className={[
            currentSupported === false ? 'mizige-box missing' : 'mizige-box',
            loadingClassName(`cursive:${currentDef?.slug ?? ''}`, currentReadyNow, currentSupported === false),
          ].filter(Boolean).join(' ')}>
            {currentSupported === false && <span className="missing-tag">未收</span>}
            <span
              className={glyphClassName(
                'mizige-char',
                `cursive:${currentDef?.slug ?? ''}`,
                currentReadyNow,
                currentSupported === false,
              )}
              style={currentSupported === false ? { fontFamily: 'var(--font-kai)', opacity: 0.35 } : undefined}
            >
              {char}
            </span>
            <span className="mizige-label">{currentDef?.label ?? '当前草书'}</span>
          </div>

          <div className={['mizige-box char-kai', loadingClassName('kai', kaiReadyNow)].filter(Boolean).join(' ')}>
            <span className={glyphClassName('mizige-char char-kai', 'kai', kaiReadyNow)}>
              {traditionalChar}
            </span>
            <span className="mizige-label">繁体楷书</span>
          </div>

          <div className={[
            zhuanSupported === false ? 'mizige-box char-zhuan missing' : 'mizige-box char-zhuan',
            loadingClassName('zhuan', zhuanReadyNow, zhuanSupported === false),
          ].filter(Boolean).join(' ')}>
            {zhuanSupported === false && <span className="missing-tag">未收</span>}
            <span
              className={glyphClassName(
                'mizige-char char-zhuan',
                'zhuan',
                zhuanReadyNow,
                zhuanSupported === false,
              )}
              style={zhuanSupported === false ? { fontFamily: 'var(--font-kai)', opacity: 0.35 } : undefined}
            >
              {char}
            </span>
            <span className="mizige-label">峄山篆</span>
          </div>
        </div>

        <button
          type="button"
          className="zoom-expand"
          aria-expanded={showAll}
          onClick={() => setShowAll((current) => !current)}
        >
          <span>
            <span className="zoom-section-title">诸家草书同字对照</span>
            <span className="zoom-expand-hint">{showAll ? '收起' : `展开 ${SIMPLIFIED_FONTS.length} 家字形`}</span>
          </span>
          <span className={showAll ? 'zoom-chevron open' : 'zoom-chevron'} aria-hidden="true">⌄</span>
        </button>
        {showAll && (
          <div className="zoom-grid">
            {SIMPLIFIED_FONTS.map((font) => {
              const supported = metaReady ? fontSupportsChar(font.slug, char) : null
              const isMissing = supported === false
              const ready = readinessIsCurrent
                ? Boolean(compareReady[font.slug])
                : metaReady && isCharFontReadySync(font.slug, char)
              const scale = getFontOpticalScale(font.slug)
              return (
                <div key={font.key} className={[
                  isMissing ? 'zoom-cell missing' : 'zoom-cell',
                  loadingClassName(`compare:${font.slug}`, ready, isMissing),
                ].filter(Boolean).join(' ')}>
                  {isMissing && <span className="missing-tag">未收</span>}
                  <span
                    className={glyphClassName('mizige-char', `compare:${font.slug}`, ready, isMissing)}
                    style={
                      isMissing
                        ? { fontFamily: 'var(--font-kai)', fontSize: '1.85rem', opacity: 0.35 }
                        : {
                            fontFamily: `'${font.family}', 'LXGW WenKai', serif`,
                            fontSize: `calc(2.15rem * ${scale})`,
                          }
                    }
                  >
                    {char}
                  </span>
                  <span className="font-preview-name">{font.label}</span>
                </div>
              )
            })}
          </div>
        )}
      </div>

      <div className="zoom-actions">
        {error && <p className="zoom-error" role="alert">{error}</p>}
        <button
          type="button"
          className={collected ? 'btn-ghost' : 'btn-primary'}
          aria-pressed={collected}
          disabled={pending || !canCollect || collectionReadFailed}
          onClick={onToggleCollect}
        >
          {collectionReadFailed ? '生字本暂不可用' : !canCollect ? '本章未出现此字' : pending ? '正在处理…' : collected ? '已在生字本 · 移除' : '收藏到生字本'}
        </button>
        <button type="button" className="btn-ghost" onClick={onClose}>
          完成
        </button>
      </div>
    </ModalShell>
  )
})
