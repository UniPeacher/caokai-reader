import { joinPath } from './paths'

/**
 * 章节渲染前的清理（ 同步 <3ms）：
 * - 删除脚本/样式/媒体等无关节点
 * - 剥离所有 style/class/id 属性 —— 避免 EPUB 内联字体覆盖草书字体
 * - 把含文本的块级元素标记为「段落单元」（data-pi），作为点按交互的最小单位
 * - 图片改写为 data-epub-src 懒加载占位属性，由阅读器通过 IntersectionObserver + Worker 按需解码
 */

const SKIP_TAGS = [
  'script', 'style', 'link', 'meta', 'title', 'head', 'base', 'noscript',
  'iframe', 'frame', 'object', 'embed', 'video', 'audio', 'source', 'track',
  'svg', 'canvas', 'map', 'area', 'form', 'input', 'button', 'select',
  'textarea', 'option', 'aside', 'nav', 'template',
]

const BLOCK_TAGS = new Set([
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'li', 'dd', 'dt',
  'pre', 'figcaption', 'td', 'th', 'caption', 'div', 'section', 'article',
  'header', 'footer', 'main', 'figure', 'ul', 'ol', 'table', 'tbody',
  'thead', 'tfoot', 'tr', 'dl', 'hr',
])

const KEEP_ATTRS = new Set(['src', 'alt', 'colspan', 'rowspan', 'data-epub-id'])

export interface SanitizedChapter {
  html: string
  /** 段落单元数量（= 最大 data-pi + 1） */
  paraCount: number
}

function isBlock(el: Element): boolean {
  return BLOCK_TAGS.has(el.tagName.toLowerCase())
}

/** 把 body 顶层连续的行内/文本节点包进 <p>，避免游离文本无法成为段落单元 */
function wrapStrayContent(doc: Document, body: HTMLElement): void {
  let buffer: Node[] = []
  const flush = () => {
    if (!buffer.length) return
    const hasContent = buffer.some(
      (n) => (n.nodeType === 3 && (n.textContent ?? '').trim()) || n.nodeType === 1,
    )
    if (hasContent) {
      const p = doc.createElement('p')
      buffer[0].parentNode?.insertBefore(p, buffer[0])
      for (const n of buffer) p.appendChild(n)
    }
    buffer = []
  }
  for (const node of Array.from(body.childNodes)) {
    if (node.nodeType === 1 && isBlock(node as Element)) flush()
    else buffer.push(node)
  }
  flush()
}

export function sanitizeChapterHtml(xhtml: string, baseDir = ''): SanitizedChapter {
  const doc = new DOMParser().parseFromString(xhtml, 'text/html')
  const body = doc.body

  // 1. 删除无关节点
  body.querySelectorAll(SKIP_TAGS.join(',')).forEach((el) => el.remove())

  // 2. 游离行内内容包进段落（必须紧跟 SKIP_TAGS 删除，避免包裹即将删除的节点）
  wrapStrayContent(doc, body)

  // 3–5. 单次遍历完成属性剥离、原生 id 保留、图片懒加载改写与段落编号。
  // 图片是否有 src 不影响 textContent，因此合并 passes 不改变段落判定；
  // querySelectorAll 保持文档顺序，嵌套块仍先判定 hasBlockChild 再跳过，data-pi 完全一致。
  let paraIndex = 0
  for (const el of Array.from(body.querySelectorAll('*'))) {
    const rawId = el.getAttribute('id')?.trim()
    if (rawId) el.setAttribute('data-epub-id', rawId)
    for (const attr of Array.from(el.attributes)) {
      if (!KEEP_ATTRS.has(attr.name)) el.removeAttribute(attr.name)
    }

    if (el.tagName.toLowerCase() === 'img') {
      const src = el.getAttribute('src')
      if (!src) {
        el.remove()
        continue
      }
      if (src.startsWith('data:image/')) {
        el.setAttribute('loading', 'lazy')
        el.setAttribute('decoding', 'async')
        el.setAttribute('class', 'epub-img')
        continue
      }
      const resolved = joinPath(baseDir, src)
      if (!resolved) {
        el.remove()
        continue
      }
      el.removeAttribute('src')
      el.setAttribute('data-epub-src', resolved)
      el.setAttribute('loading', 'lazy')
      el.setAttribute('decoding', 'async')
      el.setAttribute('class', 'epub-img epub-img-pending')
    }

    // 不含块级后代、且有实际文本的块级元素才是一个段落单元。
    if (!isBlock(el)) continue
    if (Array.from(el.children).some(isBlock)) continue
    const text = el.textContent?.trim() ?? ''
    if (text) {
      el.setAttribute('data-pi', String(paraIndex))
      paraIndex++
    }
  }

  return { html: body.innerHTML, paraCount: paraIndex }
}
