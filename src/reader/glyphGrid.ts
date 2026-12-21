/**
 * 草楷单字稀疏等位对齐引擎（轻量高性能版）：
 * - 实测全部 9 套内置草书字体与霞鹜文楷：99.95% 汉字固有字宽均为标准 1.000em，
 *   造成草楷错位的真正元凶只有三类字符：
 *   1. 全角/中文标点（如 jf/yb 逗号宽 1.256em、hczp 仅 0.162em）
 *   2. 半角 ASCII 字母、数字、拼音、符号与空格（各草书字体比例宽度与空格宽度差异极大）
 *   3. 全部 9 套草书中仅有的 24 个非 1em 汉字
 * - 因此绝大多数汉字保持原生纯文本节点（零额外 DOM 开销，原生排版/避头尾）：
 *   - 全角标点与 24 个非 1em 汉字包裹为单字 1em 定宽单元 `.cr-g`；
 *   - 拉丁字母/数字/半角符号/空格统一包裹为自然行内流 `.cr-latin`（草楷均用同一楷书度量字体，
 *     彻底杜绝固定窄盒溢出造成的中英文混叠，并保证草楷切换/旁注对照零位移）。
 */

const NON_TOGGLE_TAGS = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'PRE', 'FIGCAPTION', 'TH'])
const SKIP_WALK_TAGS = new Set(['PRE', 'CODE', 'SVG', 'SCRIPT', 'STYLE', 'NOSCRIPT'])

// 全部 9 套内置草书 TTF 中 |advance - 1.0em| > 0.015 的全部 24 个汉字
const NON_1EM_CJK = new Set(Array.from('丑丒乃久乇么义凈堽奞宠寞帇曰涛繨自萱蓓蕎赯阢魜齫'))

// 常见中文/全角标点与特殊符号（不同字体间前进宽差异大，统一锁死为 1.000em）
const FIXED_1EM_PUNCT = new Set(
  Array.from('，。、；：！？（）【】《》“”‘’—…·～「」『』〔〕〈〉〖〗〝〞﹏＿－＋＝／＼｜＠＃￥％＆＊　'),
)

const IMMEDIATE_CHAR_BUDGET = 24000

/** 判断段落是否属于需要草楷切换与单字对齐的正文单元 */
export function isToggleableParagraph(el: HTMLElement): boolean {
  if (NON_TOGGLE_TAGS.has(el.tagName)) return false
  if (el.classList.contains('reader-media-block') && !(el.textContent ?? '').trim()) return false
  return Boolean((el.textContent ?? '').trim())
}

function isAsciiWhitespace(cp: number): boolean {
  return cp === 0x20 || cp === 0x09 || cp === 0x0a || cp === 0x0d || cp === 0x0c
}

/** 判断字符是否归入统一度量字体的自然行内流（ASCII、空白、拉丁扩展/拼音、希腊字母与常见数学/箭头符号） */
function isMetricLatinCodePoint(cp: number): boolean {
  if (isAsciiWhitespace(cp)) return true
  if (cp >= 0x21 && cp <= 0x7e) return true
  if (cp === 0x00b7) return false // 中文间隔号 · 归入全角 1em 标点单元
  if (cp >= 0x00a0 && cp <= 0x024f) return true
  if (cp >= 0x0342 && cp <= 0x0345) return true
  if (cp >= 0x0370 && cp <= 0x03ff) return true
  if (cp >= 0x1e00 && cp <= 0x1fff) return true
  if (cp >= 0x2070 && cp <= 0x209f) return true
  if (cp >= 0x2190 && cp <= 0x22ff) return true
  if (cp >= 0x1d400 && cp <= 0x1d7ff) return true
  return false
}

/** 判断字符是否需要全角 1em 标点单元（统一度量字体） */
function isFullWidthPunctCell(ch: string, cp: number): boolean {
  if (FIXED_1EM_PUNCT.has(ch)) return true
  // 全角标点/全角 ASCII/CJK 标点区/通用标点区（如破折号、省略号、引号）
  if (
    (cp >= 0x2010 && cp <= 0x203f) ||
    (cp >= 0x3000 && cp <= 0x303f) ||
    (cp >= 0xff01 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6)
  ) {
    return true
  }
  return false
}

/** 判断字符是否需要全角 1em 定宽单元（标点或 24 个非 1em 汉字） */
function needsFullWidthCell(ch: string, cp: number): boolean {
  return NON_1EM_CJK.has(ch) || isFullWidthPunctCell(ch, cp)
}

function buildSparseFragment(doc: Document, data: string): DocumentFragment | null {
  const chars = Array.from(data)
  let needsWrap = false
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]
    const cp = ch.codePointAt(0) ?? 0
    if (isMetricLatinCodePoint(cp) || needsFullWidthCell(ch, cp)) {
      needsWrap = true
      break
    }
  }
  if (!needsWrap) return null

  const frag = doc.createDocumentFragment()
  let plainBuf = ''
  const flushPlain = () => {
    if (!plainBuf) return
    frag.appendChild(doc.createTextNode(plainBuf))
    plainBuf = ''
  }

  let i = 0
  while (i < chars.length) {
    const ch = chars[i]
    const cp = ch.codePointAt(0) ?? 0

    // 连续拉丁/数字/半角符号/空格合并为单个自然行内流 span，不设固定宽度、自然断行
    if (isMetricLatinCodePoint(cp)) {
      let j = i + 1
      while (j < chars.length && isMetricLatinCodePoint(chars[j].codePointAt(0) ?? 0)) j++
      flushPlain()
      const span = doc.createElement('span')
      span.className = 'cr-latin'
      span.textContent = chars.slice(i, j).join('')
      frag.appendChild(span)
      i = j
      continue
    }

    if (needsFullWidthCell(ch, cp)) {
      flushPlain()
      const span = doc.createElement('span')
      span.className = NON_1EM_CJK.has(ch) ? 'cr-g' : 'cr-g cr-p'
      span.textContent = ch
      frag.appendChild(span)
      i++
      continue
    }

    plainBuf += ch
    i++
  }

  flushPlain()
  return frag
}

function hasSkippedAncestor(node: Node, root: HTMLElement): boolean {
  let parent = node.parentElement
  while (parent && parent !== root) {
    if (
      SKIP_WALK_TAGS.has(parent.tagName) ||
      parent.classList.contains('cr-g') ||
      parent.classList.contains('cr-latin')
    ) {
      return true
    }
    parent = parent.parentElement
  }
  return false
}

/** 判断纯空白文本节点是否处于段落首尾（浏览器会自动折叠，无需额外包裹） */
function isEdgeWhitespaceTextNode(node: Text, para: HTMLElement): boolean {
  if (/\S/.test(node.data)) return false
  return node.parentNode === para && (!node.previousSibling || !node.nextSibling)
}

/** 将单个段落执行稀疏等位对齐（幂等） */
export function alignParagraphGlyphs(para: HTMLElement): boolean {
  if (para.dataset.crAligned === '1') return false
  if (!isToggleableParagraph(para)) return false

  const doc = para.ownerDocument
  const walker = doc.createTreeWalker(para, NodeFilter.SHOW_TEXT)
  const textNodes: Text[] = []
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n as Text
    if (!t.data) continue
    if (isEdgeWhitespaceTextNode(t, para)) continue
    if (hasSkippedAncestor(t, para)) continue
    textNodes.push(t)
  }

  for (const textNode of textNodes) {
    const parent = textNode.parentNode
    if (!parent) continue
    const frag = buildSparseFragment(doc, textNode.data)
    if (frag) parent.replaceChild(frag, textNode)
  }

  para.dataset.crAligned = '1'
  return true
}

/** 判断段落是否具备首行两字缩进（与 CSS `.reader-content p, .reader-content dd` 一致） */
export function paragraphHasIndent(para: HTMLElement): boolean {
  const tag = para.tagName
  if (tag !== 'P' && tag !== 'DD') return false
  if (para.classList.contains('reader-media-block')) return false
  if (para.closest('blockquote')) return false
  return true
}

/** 构建与原草书段落单字 1:1 对齐的旁注楷书对照节点 */
export function buildAlignedCompareNode(para: HTMLElement): HTMLDivElement | null {
  alignParagraphGlyphs(para)
  const text = para.textContent?.trim()
  if (!text) return null

  const doc = para.ownerDocument
  const box = doc.createElement('div')
  box.className = 'compare-copy'

  const head = doc.createElement('div')
  head.className = 'compare-copy-head'
  const badge = doc.createElement('span')
  badge.className = 'seal-badge'
  badge.textContent = '楷书释文'
  const hint = doc.createElement('span')
  hint.textContent = '轻点收起'
  head.append(badge, hint)

  const body = doc.createElement('div')
  body.className = 'compare-copy-body'
  if (paragraphHasIndent(para)) {
    body.dataset.indent = '1'
  }

  for (const child of Array.from(para.childNodes)) {
    const cloned = child.cloneNode(true)
    if (cloned.nodeType === Node.ELEMENT_NODE) {
      const el = cloned as HTMLElement
      if (el.tagName === 'IMG') continue
      el.querySelectorAll('img').forEach((img) => img.remove())
      el.querySelectorAll('.char-hl').forEach((hl) => {
        const parent = hl.parentNode
        if (!parent) return
        while (hl.firstChild) parent.insertBefore(hl.firstChild, hl)
        hl.remove()
      })
      for (const target of [el, ...Array.from(el.querySelectorAll<HTMLElement>('*'))]) {
        target.removeAttribute('id')
        target.removeAttribute('data-epub-id')
        target.removeAttribute('data-pi')
        target.removeAttribute('tabindex')
        target.removeAttribute('aria-keyshortcuts')
        target.removeAttribute('title')
      }
    }
    body.appendChild(cloned)
  }

  box.append(head, body)
  return box
}

function findVisibleAnchor(
  paragraphs: HTMLElement[],
  viewport: HTMLElement | null,
  isVertical: boolean,
): HTMLElement | null {
  if (isVertical && viewport) {
    const vRect = viewport.getBoundingClientRect()
    for (const p of paragraphs) {
      const r = p.getBoundingClientRect()
      if (r.right >= vRect.left && r.left <= vRect.right) return p
    }
    return null
  }
  const vh = window.innerHeight
  for (const p of paragraphs) {
    const r = p.getBoundingClientRect()
    if (r.bottom >= 0 && r.top <= vh) return p
  }
  return null
}

/**
 * 为当前章节启用稀疏单字等位对齐。
 * 稀疏模式下每章仅包裹 ~10% 字符（标点与半角字母数字），24000 字以内均可在数毫秒内完成。
 */
export function attachChapterGlyphGrid(
  content: HTMLElement,
  viewport: HTMLElement | null,
  isVertical: boolean,
  onScrollCompensate?: () => void,
): () => void {
  const paragraphs = Array.from(content.querySelectorAll<HTMLElement>('[data-pi]')).filter(
    isToggleableParagraph,
  )
  if (!paragraphs.length) return () => undefined

  let totalChars = 0
  for (const p of paragraphs) {
    totalChars += (p.textContent ?? '').length
  }

  if (totalChars <= IMMEDIATE_CHAR_BUDGET) {
    for (const p of paragraphs) alignParagraphGlyphs(p)
    return () => undefined
  }

  const alignWithCompensation = (batch: HTMLElement[]) => {
    const pending = batch.filter((p) => p.isConnected && p.dataset.crAligned !== '1')
    if (!pending.length) return

    const anchor = findVisibleAnchor(paragraphs, viewport, isVertical)
    const beforePos = anchor
      ? isVertical
        ? anchor.getBoundingClientRect().right
        : anchor.getBoundingClientRect().top
      : null

    for (const p of pending) alignParagraphGlyphs(p)

    if (anchor && beforePos !== null && anchor.isConnected) {
      const afterPos = isVertical
        ? anchor.getBoundingClientRect().right
        : anchor.getBoundingClientRect().top
      const delta = afterPos - beforePos
      if (Math.abs(delta) > 0.5) {
        onScrollCompensate?.()
        if (isVertical && viewport) {
          viewport.scrollBy({ left: delta, behavior: 'instant' as ScrollBehavior })
        } else {
          window.scrollBy({ top: delta, behavior: 'instant' as ScrollBehavior })
        }
      }
    }
  }

  const vRect = isVertical && viewport ? viewport.getBoundingClientRect() : null
  const immediate: HTMLElement[] = []
  for (const p of paragraphs) {
    const r = p.getBoundingClientRect()
    const near = isVertical && vRect
      ? r.right >= vRect.left - vRect.width * 1.5 && r.left <= vRect.right + vRect.width * 1.5
      : r.bottom >= -window.innerHeight * 1.5 && r.top <= window.innerHeight * 2.5
    if (near) immediate.push(p)
  }
  alignWithCompensation(immediate.length ? immediate : paragraphs.slice(0, 20))

  let disposed = false
  const observer = new IntersectionObserver(
    (entries) => {
      if (disposed) return
      const hits: HTMLElement[] = []
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        const target = entry.target as HTMLElement
        observer.unobserve(target)
        if (target.dataset.crAligned !== '1') hits.push(target)
      }
      if (hits.length) alignWithCompensation(hits)
    },
    {
      root: isVertical ? viewport : null,
      rootMargin: '1000px 1000px',
    },
  )

  for (const p of paragraphs) {
    if (p.dataset.crAligned !== '1') observer.observe(p)
  }

  return () => {
    disposed = true
    observer.disconnect()
  }
}
