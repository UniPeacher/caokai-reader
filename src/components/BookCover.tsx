import { useEffect, useRef, useState } from 'react'
import { getBookCover } from '../db'
import type { BookMeta } from '../types'

export function BookCover({ book }: { book: BookMeta }) {
  const fallbackRef = useRef<HTMLDivElement>(null)
  const [cover, setCover] = useState<string | undefined>()
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    setFailed(false)
    if (book.coverUrl || !book.hasCover) {
      setCover(undefined)
      return
    }
    const element = fallbackRef.current
    let active = true
    let url: string | undefined
    const controller = new AbortController()
    const load = () => {
      const cover = getBookCover(book.id)
      void cover.then((blob) => {
        if (!active || !blob) return
        url = URL.createObjectURL(blob)
        setCover(url)
      }).catch(() => {
        // Keep the text cover if the database entry cannot be read.
      })
    }
    let observer: IntersectionObserver | undefined
    if (element && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver((entries) => {
        if (!active || !entries.some((entry) => entry.isIntersecting)) return
        observer?.disconnect()
        load()
      }, { rootMargin: '240px' })
      observer.observe(element)
    } else {
      load()
    }
    return () => {
      active = false
      controller.abort()
      observer?.disconnect()
      if (url) URL.revokeObjectURL(url)
    }
  }, [book.id, book.hasCover, book.coverUrl])

  const src = failed ? undefined : (book.coverUrl || cover)

  return src ? (
    <img
      className="book-cover"
      src={src}
      alt={book.title}
      loading="lazy"
      decoding="async"
      draggable={false}
      onError={() => setFailed(true)}
    />
  ) : (
    <div ref={fallbackRef} className="book-cover-fallback" aria-hidden="true">
      <span className="cover-fallback-title">{book.title.slice(0, 6)}</span>
      <span className="cover-fallback-mark">草楷</span>
    </div>
  )
}
