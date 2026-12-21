import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { readChapterImage } from '../epub/workerClient'

interface ChapterImages {
  images: NodeListOf<HTMLImageElement>
  load: (image: HTMLImageElement) => void
}

export function useChapterImages(
  contentRef: RefObject<HTMLDivElement>,
  viewportRef: RefObject<HTMLDivElement>,
  bookId: string,
  html: string,
  spineIndex: number,
  error: string | null,
  isVertical: boolean,
): void {
  const scopeRef = useRef<ChapterImages | null>(null)

  useLayoutEffect(() => {
    const content = contentRef.current
    if (!content || !html) return

    // Add layout and accessibility metadata to old and new cached chapters.
    const allImages = content.querySelectorAll<HTMLImageElement>('img.epub-img')
    content.classList.toggle('has-media', allImages.length > 0)
    for (const image of allImages) {
      image.tabIndex = 0
      image.setAttribute('role', 'button')
      image.setAttribute('aria-label', `查看大图：${image.alt || '正文图片'}`)
      const block = image.closest<HTMLElement>('p, figure, div')
      if (block && block !== content && block.querySelectorAll('img').length === 1 &&
          (!block.textContent?.trim() || block.tagName === 'FIGURE')) {
        block.classList.add('reader-media-block')
      } else {
        image.classList.add('reader-media-inline')
      }
    }

    const images = content.querySelectorAll<HTMLImageElement>('img[data-epub-src]')
    if (!images.length) return
    const lifetime = new AbortController()
    const requests = new Map<string, Promise<string | null>>()
    const urls = new Set<string>()

    const requestImage = (path: string) => {
      const existing = requests.get(path)
      if (existing) return existing
      const request = readChapterImage(bookId, path, lifetime.signal)
        .then((blob) => {
          if (!blob || lifetime.signal.aborted) return null
          const url = URL.createObjectURL(blob)
          urls.add(url)
          return url
        })
        .catch(() => null)
        .then((url) => {
          if (!url) requests.delete(path)
          return url
        })
      requests.set(path, request)
      return request
    }


    scopeRef.current = {
      images,
      load(image) {
        const path = image.dataset.epubSrc
        if (!path || image.dataset.epubLoaded) return
        image.dataset.epubLoaded = 'loading'


        void requestImage(path).then((url) => {
          if (lifetime.signal.aborted) return
          if (!url) {
            delete image.dataset.epubLoaded
            return
          }
          image.onload = () => {
            image.dataset.epubLoaded = '1'
            image.classList.remove('epub-img-pending')
            image.classList.add('epub-img-loaded')
          }
          image.src = url
        })
      },
    }

    return () => {
      lifetime.abort()
      scopeRef.current = null
      for (const url of urls) URL.revokeObjectURL(url)
      for (const image of images) {
        image.onload = null
        delete image.dataset.epubLoaded
      }
    }
  }, [bookId, contentRef, html, spineIndex, error])

  useEffect(() => {
    const scope = scopeRef.current
    if (!scope) return
    if (typeof IntersectionObserver === 'undefined') {
      scope.images.forEach(scope.load)
      return
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          const image = entry.target as HTMLImageElement
          observer.unobserve(image)
          scope.load(image)
        }
      },
      { root: isVertical ? viewportRef.current : null, rootMargin: isVertical ? '0px 420px' : '420px 0px' },
    )
    for (const image of scope.images) {
      if (!image.dataset.epubLoaded) observer.observe(image)
    }
    return () => observer.disconnect()
  }, [bookId, error, html, isVertical, spineIndex, viewportRef])
}
