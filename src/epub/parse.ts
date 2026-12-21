import type { SpineItem, TocEntry } from '../types'
import { decodeSafe, joinPath } from './paths'

function extractFragment(href: string): string | undefined {
  const hashIdx = href.indexOf('#')
  if (hashIdx === -1) return undefined
  const frag = decodeSafe(href.slice(hashIdx + 1)).trim()
  return frag || undefined
}

export interface ParsedOpf {
  title: string
  author: string
  spine: SpineItem[]
  spineIndexByHref: Map<string, number>
  coverItem?: { href: string; mediaType: string }
  navItem?: { href: string }
  ncxItem?: { href: string }
}

function localAll(root: Document | Element, name: string): Element[] {
  return Array.from(root.getElementsByTagName('*')).filter((el) => el.localName === name)
}

function firstLocal(root: Document | Element, name: string): Element | undefined {
  return localAll(root, name)[0]
}

export function parseContainerXml(containerXml: string): string {
  const containerDoc = new DOMParser().parseFromString(containerXml, 'application/xml')
  const opfPath = firstLocal(containerDoc, 'rootfile')?.getAttribute('full-path')
  if (!opfPath) throw new Error('不是有效的 EPUB 文件（缺少 OPF）')
  return opfPath
}

export function parseOpf(opfXml: string, opfDir: string): ParsedOpf {
  const opf = new DOMParser().parseFromString(opfXml, 'application/xml')
  const title = firstLocal(opf, 'title')?.textContent?.trim() || ''
  const author = firstLocal(opf, 'creator')?.textContent?.trim() || ''

  interface ManifestItem {
    href: string
    mediaType: string
    properties: string
  }
  const manifest = new Map<string, ManifestItem>()
  for (const el of localAll(opf, 'item')) {
    const id = el.getAttribute('id')
    const href = el.getAttribute('href')
    if (!id || !href) continue
    manifest.set(id, {
      href: joinPath(opfDir, href),
      mediaType: el.getAttribute('media-type') ?? '',
      properties: el.getAttribute('properties') ?? '',
    })
  }

  const spine: SpineItem[] = []
  const spineIndexByHref = new Map<string, number>()
  for (const el of localAll(opf, 'itemref')) {
    const idref = el.getAttribute('idref')
    const item = idref ? manifest.get(idref) : undefined
    if (!item) continue
    if (!spineIndexByHref.has(item.href)) spineIndexByHref.set(item.href, spine.length)
    spine.push({ href: item.href })
  }
  if (!spine.length) throw new Error('这本书没有可读的章节内容')

  const coverManifest =
    Array.from(manifest.values()).find((m) => m.properties.split(/\s+/).includes('cover-image')) ??
    (() => {
      const meta = localAll(opf, 'meta').find((m) => m.getAttribute('name') === 'cover')
      return meta?.getAttribute('content') ? manifest.get(meta.getAttribute('content')!) : undefined
    })()

  const navManifest = Array.from(manifest.values()).find((m) =>
    m.properties.split(/\s+/).includes('nav'),
  )
  const ncxManifest =
    Array.from(manifest.values()).find((m) => m.mediaType === 'application/x-dtbncx+xml') ??
    (() => {
      const tocId = firstLocal(opf, 'spine')?.getAttribute('toc')
      return tocId ? manifest.get(tocId) : undefined
    })()

  return {
    title,
    author,
    spine,
    spineIndexByHref,
    coverItem: coverManifest
      ? { href: coverManifest.href, mediaType: coverManifest.mediaType || 'image/jpeg' }
      : undefined,
    navItem: navManifest ? { href: navManifest.href } : undefined,
    ncxItem: ncxManifest ? { href: ncxManifest.href } : undefined,
  }
}

export function parseNavToc(
  navHtml: string,
  navDir: string,
  spineIndexByHref: Map<string, number>,
): TocEntry[] {
  const toc: TocEntry[] = []
  const navDoc = new DOMParser().parseFromString(navHtml, 'text/html')
  for (const a of Array.from(navDoc.querySelectorAll('a[href]'))) {
    const titleText = a.textContent?.trim() ?? ''
    const rawHref = a.getAttribute('href')!
    const idx = spineIndexByHref.get(joinPath(navDir, rawHref))
    if (idx !== undefined && titleText) {
      let depth = -1
      let parent = a.parentElement
      while (parent) {
        if (parent.tagName === 'OL' || parent.tagName === 'UL') depth++
        parent = parent.parentElement
      }
      const level = Math.max(0, Math.min(2, depth))
      const fragment = extractFragment(rawHref)
      toc.push({
        title: titleText,
        spineIndex: idx,
        ...(fragment ? { fragment } : {}),
        ...(level > 0 ? { level } : {}),
      })
    }
  }
  return toc
}

export function parseNcxToc(
  ncxXml: string,
  ncxDir: string,
  spineIndexByHref: Map<string, number>,
): TocEntry[] {
  const toc: TocEntry[] = []
  const ncx = new DOMParser().parseFromString(ncxXml, 'application/xml')
  const walk = (parent: Element, level: number) => {
    for (const child of Array.from(parent.children)) {
      if (child.localName !== 'navPoint') continue
      const navLabel = Array.from(child.children).find((el) => el.localName === 'navLabel')
      const content = Array.from(child.children).find((el) => el.localName === 'content')
      const label = (navLabel ? firstLocal(navLabel, 'text') : firstLocal(child, 'text'))?.textContent?.trim() ?? ''
      const src = content?.getAttribute('src') ?? ''
      if (src && label) {
        const idx = spineIndexByHref.get(joinPath(ncxDir, src))
        if (idx !== undefined) {
          const fragment = extractFragment(src)
          const clamped = Math.max(0, Math.min(2, level))
          toc.push({
            title: label,
            spineIndex: idx,
            ...(fragment ? { fragment } : {}),
            ...(clamped > 0 ? { level: clamped } : {}),
          })
        }
      }
      walk(child, level + 1)
    }
  }
  const navMap = firstLocal(ncx, 'navMap')
  if (navMap) walk(navMap, 0)
  return toc
}

export function applyTocToSpine(spine: SpineItem[], toc: TocEntry[]): void {
  for (const entry of toc) {
    if (spine[entry.spineIndex] && !spine[entry.spineIndex].title) {
      spine[entry.spineIndex].title = entry.title
    }
  }
}
