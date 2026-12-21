import { useEffect, useRef, useState } from 'react'
import { ModalShell } from './ModalShell'
import { CloseIcon } from './icons'

export interface ReaderImageSource { url: string; alt: string }

const MIN_SCALE = 1
const MAX_SCALE = 4

export function ReaderImage({ open, source, onClose }: { open: boolean; source: ReaderImageSource; onClose: () => void }) {
  const [original, setOriginal] = useState(false)
  const [scale, setScale] = useState(1)
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const pinchRef = useRef<{ distance: number; scale: number } | null>(null)
  const lastTapRef = useRef(0)

  useEffect(() => {
    if (!open) return
    setOriginal(false)
    setScale(1)
    setLoaded(false)
    setFailed(false)
  }, [open, source.url])

  // 双击 / 双指捏合缩放：在「完整显示」与放大查看之间切换，桌面端仍可用「原始大小」按钮。
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const distance = (touches: TouchList) => {
      const a = touches[0]
      const b = touches[1]
      return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
    }
    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length === 2) {
        pinchRef.current = { distance: Math.max(1, distance(event.touches)), scale }
      }
    }
    const onTouchMove = (event: TouchEvent) => {
      if (event.touches.length === 2 && pinchRef.current) {
        event.preventDefault()
        const next = pinchRef.current.scale * (distance(event.touches) / pinchRef.current.distance)
        setScale(Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(next * 100) / 100)))
      }
    }
    const onTouchEnd = (event: TouchEvent) => {
      if (event.touches.length < 2) pinchRef.current = null
    }
    el.addEventListener('touchstart', onTouchStart, { passive: true })
    el.addEventListener('touchmove', onTouchMove, { passive: false })
    el.addEventListener('touchend', onTouchEnd, { passive: true })
    el.addEventListener('touchcancel', onTouchEnd, { passive: true })
    return () => {
      el.removeEventListener('touchstart', onTouchStart)
      el.removeEventListener('touchmove', onTouchMove)
      el.removeEventListener('touchend', onTouchEnd)
      el.removeEventListener('touchcancel', onTouchEnd)
    }
  }, [scale])

  const zoomed = original || scale > 1.01

  const toggleZoom = () => {
    const now = performance.now()
    const isDoubleTap = now - lastTapRef.current < 280
    lastTapRef.current = now
    if (!isDoubleTap) return
    if (zoomed) {
      setOriginal(false)
      setScale(1)
    } else {
      setScale(2)
    }
  }

  return (
    <ModalShell open={open} onClose={onClose} label="查看正文图片" panelClassName="reader-image-dialog" backdropClassName="modal-center">
      <div className="sheet-header">
        <div>
          <h3>正文图片</h3>
          <p className="sheet-subtitle">{zoomed ? '拖动查看图片各处 · 双击还原' : '轻点图片可放大细节，或切换原始大小'}</p>
        </div>
        <button type="button" className="btn-icon" aria-label="关闭正文图片" onClick={onClose}><CloseIcon size={20} /></button>
      </div>
      <div
        ref={scrollRef}
        className={`reader-image-scroll${zoomed ? ' is-original' : ''}`}
        tabIndex={0}
        role="region"
        aria-label="图片查看区域"
        onClick={toggleZoom}
      >
        {failed ? (
          <div className="reader-image-error" role="alert">图片加载失败，请检查网络后重试。</div>
        ) : (
          <>
            {!loaded && <div className="reader-image-loading" role="status">图片加载中…</div>}
            <img
              src={source.url}
              alt={source.alt}
              draggable={false}
              style={!original && scale > 1 ? { transform: `scale(${scale})`, transformOrigin: 'center top' } : undefined}
              onLoad={() => setLoaded(true)}
              onError={() => setFailed(true)}
            />
          </>
        )}
      </div>
      <div className="reader-image-actions">
        {!failed && (
          <button type="button" className="btn-ghost" onClick={() => { setOriginal(false); setScale((value) => (value > 1.01 ? 1 : 2)) }}>
            {scale > 1.01 ? '还原大小' : '放大查看'}
          </button>
        )}
        <button type="button" className="btn-ghost" onClick={() => { setScale(1); setOriginal((value) => !value) }}>
          {original ? '适合屏幕' : '原始大小'}
        </button>
        <button type="button" className="btn-primary" onClick={onClose}>返回阅读</button>
      </div>
    </ModalShell>
  )
}
