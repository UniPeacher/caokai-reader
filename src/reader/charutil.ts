/**
 * 单字定位与高亮工具。
 * 段落内的偏移一律用 Unicode 码位（code point）计数，避免代理对（生僻字）错位。
 * 零临时数组分配：直接用 UTF-16 代理对扫描替代 Array.from。
 */

export interface CharHit {
  char: string
  /** 字符所在的段落单元 */
  para: HTMLElement
  /** 段落内码位偏移 */
  cpOffset: number
}

function caretRangeFromPoint(x: number, y: number): Range | null {
  const d = document as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
  }
  if (typeof d.caretRangeFromPoint === 'function') {
    return d.caretRangeFromPoint(x, y)
  }
  if (typeof d.caretPositionFromPoint === 'function') {
    const pos = d.caretPositionFromPoint(x, y)
    if (!pos || !pos.offsetNode) return null
    try {
      const range = document.createRange()
      range.setStart(pos.offsetNode, pos.offset)
      range.collapse(true)
      return range
    } catch {
      return null
    }
  }
  return null
}

/** 零分配统计字符串 [0, end) 区间内的 Unicode 码位数量 */
function cpLength(s: string, end = s.length): number {
  let count = 0
  const limit = Math.min(end, s.length)
  for (let i = 0; i < limit; i++) {
    const c = s.charCodeAt(i)
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < limit) {
      const next = s.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) i++
    }
    count++
  }
  return count
}

function isWhitespace(cp: number): boolean {
  if (cp === 0x20 || cp === 0x09 || cp === 0x0a || cp === 0x0d || cp === 0x3000 || cp === 0xa0) {
    return true
  }
  if (cp < 0x80) return false
  return /\s/u.test(String.fromCodePoint(cp))
}

function normalizeUnitOffset(text: string, offset: number): number {
  let idx = Math.min(Math.max(offset, 0), Math.max(text.length - 1, 0))
  if (idx > 0) {
    const c = text.charCodeAt(idx)
    const prev = text.charCodeAt(idx - 1)
    if (c >= 0xdc00 && c <= 0xdfff && prev >= 0xd800 && prev <= 0xdbff) {
      idx--
    }
  }
  return idx
}

function firstTextNode(el: Node): Text | null {
  if (el.nodeType === Node.TEXT_NODE) return (el as Text).data.length > 0 ? (el as Text) : null
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n as Text
    if (t.data.length > 0) return t
  }
  return null
}

function lastTextNode(el: Node): Text | null {
  if (el.nodeType === Node.TEXT_NODE) return (el as Text).data.length > 0 ? (el as Text) : null
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let last: Text | null = null
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n as Text
    if (t.data.length > 0) last = t
  }
  return last
}

function resolveCaretTextPoint(
  node: Node,
  offset: number,
): { node: Text; offset: number } | null {
  if (node.nodeType === Node.TEXT_NODE) {
    return { node: node as Text, offset }
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return null
  const el = node as HTMLElement
  if (el.closest('.compare-copy')) return null

  const cell = el.closest<HTMLElement>('.cr-g, .cr-latin')
  if (cell) {
    const before = document.createRange()
    before.selectNodeContents(cell)
    before.setEnd(node, offset)

    let remaining = before.toString().length
    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT)
    let last: Text | null = null
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = n as Text
      last = text
      if (remaining <= text.data.length) {
        return { node: text, offset: remaining }
      }
      remaining -= text.data.length
    }
    return last ? { node: last, offset: last.data.length } : null
  }

  // 光标落在段落或内联元素边界（例如 <p> 中紧邻 .cr-latin 之前/之后）时，向相邻子节点解析文本节点
  const para = el.closest<HTMLElement>('[data-pi]')
  if (!para) return null
  const children = el.childNodes
  for (let i = offset; i < children.length; i++) {
    const child = children[i]
    if (child instanceof HTMLElement && child.closest('.compare-copy')) continue
    const t = firstTextNode(child)
    if (t) return { node: t, offset: 0 }
  }
  for (let i = Math.min(offset - 1, children.length - 1); i >= 0; i--) {
    const child = children[i]
    if (child instanceof HTMLElement && child.closest('.compare-copy')) continue
    const t = lastTextNode(child)
    if (t) return { node: t, offset: Math.max(t.data.length - 1, 0) }
  }
  return null
}

/** 文本节点内仅有空白时，在所属段落的相邻文本节点中寻找最近的非空白字符 */
function findAdjacentNonWhitespace(
  para: HTMLElement,
  current: Text,
): { node: Text; unitOffset: number; cp: number } | null {
  const walker = document.createTreeWalker(para, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  let curIdx = -1
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n as Text
    if (t.parentElement?.closest('.compare-copy')) continue
    if (t === current) curIdx = nodes.length
    nodes.push(t)
  }
  if (curIdx < 0) return null

  for (let i = curIdx + 1; i < nodes.length; i++) {
    const s = nodes[i].data
    for (let u = 0; u < s.length; ) {
      const c = s.codePointAt(u)!
      if (!isWhitespace(c)) return { node: nodes[i], unitOffset: u, cp: c }
      u += c > 0xffff ? 2 : 1
    }
  }
  for (let i = curIdx - 1; i >= 0; i--) {
    const s = nodes[i].data
    for (let u = s.length - 1; u >= 0; u--) {
      const norm = normalizeUnitOffset(s, u)
      const c = s.codePointAt(norm)
      if (c !== undefined && !isWhitespace(c)) return { node: nodes[i], unitOffset: norm, cp: c }
      u = norm
    }
  }
  return null
}

/** 取屏幕坐标下的字符及其在段落内的码位偏移 */
export function charAtPoint(x: number, y: number): CharHit | null {
  // 单字定宽单元（标点/非1em汉字）可直接命中；多字符自然流（.cr-latin）交由 caretRangeFromPoint 精确定位单字
  const directEl = document.elementFromPoint(x, y)
  const glyphCell = directEl?.closest<HTMLElement>('.cr-g')
  if (glyphCell && !glyphCell.closest('.compare-copy')) {
    const para = glyphCell.closest<HTMLElement>('[data-pi]')
    const textNode = firstTextNode(glyphCell)
    if (para && textNode && textNode.data.length > 0) {
      const cp = textNode.data.codePointAt(0)
      if (cp !== undefined && !isWhitespace(cp)) {
        const paraText = para.textContent ?? ''
        const cpOffset = cpOffsetBefore(para, textNode, 0)
        return {
          char: String.fromCodePoint(cp),
          para,
          cpOffset: Math.min(cpOffset, Math.max(cpLength(paraText) - 1, 0)),
        }
      }
    }
  }

  const range = caretRangeFromPoint(x, y)
  if (!range) return null
  const resolved = resolveCaretTextPoint(range.startContainer, range.startOffset)
  if (!resolved) return null
  let textNode = resolved.node
  const rawOffset = resolved.offset
  const parent = textNode.parentElement
  if (parent?.closest('.compare-copy')) return null
  const para = parent?.closest<HTMLElement>('[data-pi]')
  if (!para) return null

  const text = textNode.data
  if (!text.length) return null

  let unitOffset = normalizeUnitOffset(text, rawOffset)
  let cp = text.codePointAt(unitOffset)
  if (cp === undefined) return null

  // 落在空白上时先在当前节点向前后找非空白字符，若节点本身全为空白（如行内空格 .cr-latin）则跨节点查找
  if (isWhitespace(cp)) {
    const step = cp > 0xffff ? 2 : 1
    const candidates = [unitOffset - 1, unitOffset + step]
    for (const rawCand of candidates) {
      if (rawCand < 0 || rawCand >= text.length) continue
      const cand = normalizeUnitOffset(text, rawCand)
      const c = text.codePointAt(cand)
      if (c !== undefined && !isWhitespace(c)) {
        unitOffset = cand
        cp = c
        break
      }
    }
    if (isWhitespace(cp)) {
      const adj = findAdjacentNonWhitespace(para, textNode)
      if (!adj) return null
      textNode = adj.node
      unitOffset = adj.unitOffset
      cp = adj.cp
    }
  }

  const paraText = para.textContent ?? ''
  const cpOffset = cpOffsetBefore(para, textNode, unitOffset)
  return {
    char: String.fromCodePoint(cp),
    para,
    cpOffset: Math.min(cpOffset, Math.max(cpLength(paraText) - 1, 0)),
  }
}

/** 目标文本节点内 unitOffset 之前，段落里累积了多少码位 */
function cpOffsetBefore(para: HTMLElement, target: Text, unitOffset: number): number {
  let count = 0
  const walker = document.createTreeWalker(para, NodeFilter.SHOW_TEXT)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n as Text
    if (t === target) return count + cpLength(t.data, unitOffset)
    count += cpLength(t.data)
  }
  return count
}

/**
 * 在段落里高亮第 cpOffset 个码位对应的字符：把它包进 span.char-hl。
 * 返回该 span（调用方负责之后清理）。
 */
export function highlightCharInPara(para: HTMLElement, cpOffset: number): HTMLElement | null {
  let seen = 0
  const walker = document.createTreeWalker(para, NodeFilter.SHOW_TEXT)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const textNode = n as Text
    const data = textNode.data
    const len = cpLength(data)
    if (seen + len > cpOffset) {
      const localCp = cpOffset - seen
      let unitStart = 0
      let index = 0
      while (unitStart < data.length && index < localCp) {
        const c = data.charCodeAt(unitStart)
        if (c >= 0xd800 && c <= 0xdbff && unitStart + 1 < data.length) {
          const next = data.charCodeAt(unitStart + 1)
          if (next >= 0xdc00 && next <= 0xdfff) unitStart++
        }
        unitStart++
        index++
      }
      if (unitStart >= data.length) return null

      const c0 = data.charCodeAt(unitStart)
      let chLen = 1
      if (c0 >= 0xd800 && c0 <= 0xdbff && unitStart + 1 < data.length) {
        const c1 = data.charCodeAt(unitStart + 1)
        if (c1 >= 0xdc00 && c1 <= 0xdfff) chLen = 2
      }

      const tail = unitStart + chLen < data.length ? textNode.splitText(unitStart + chLen) : null
      const charNode = unitStart > 0 ? textNode.splitText(unitStart) : textNode
      const span = document.createElement('span')
      span.className = 'char-hl'
      charNode.parentNode?.insertBefore(span, charNode)
      span.appendChild(charNode)
      void tail
      return span
    }
    seen += len
  }
  return null
}