import type { NormRect } from '../../shared/types'

/**
 * Merges horizontally adjacent client rects on the same line so multi-span selections
 * (such as PDF TextLayer spans or Markdown inline code/bold) yield clean highlight bands.
 */
export function mergeLineRects(rects: NormRect[]): NormRect[] {
  if (!rects.length) return []
  const sorted = [...rects].sort((a, b) => a.y - b.y || a.x - b.x)
  const merged: NormRect[] = []
  for (const r of sorted) {
    if (r.w <= 0 || r.h <= 0) continue
    const prev = merged.at(-1)
    if (
      prev &&
      Math.abs(prev.y - r.y) <= Math.max(prev.h, r.h) * 0.45 &&
      Math.abs(prev.h - r.h) <= Math.max(prev.h, r.h) * 0.5 &&
      r.x <= prev.x + prev.w + 0.015
    ) {
      const right = Math.max(prev.x + prev.w, r.x + r.w)
      const top = Math.min(prev.y, r.y)
      const bottom = Math.max(prev.y + prev.h, r.y + r.h)
      prev.x = Math.min(prev.x, r.x)
      prev.y = top
      prev.w = right - prev.x
      prev.h = bottom - top
    } else {
      merged.push({ ...r })
    }
  }
  return merged
}

export function rangeToNormRects(range: Range, container: HTMLElement): NormRect[] {
  const box = container.getBoundingClientRect()
  if (box.width <= 0 || box.height <= 0) return []
  const raw: NormRect[] = []
  for (const r of Array.from(range.getClientRects())) {
    if (r.width < 1 || r.height < 1) continue
    const left = Math.max(box.left, r.left)
    const top = Math.max(box.top, r.top)
    const right = Math.min(box.right, r.right)
    const bottom = Math.min(box.bottom, r.bottom)
    if (right <= left || bottom <= top) continue
    raw.push({
      x: Number(((left - box.left) / box.width).toFixed(5)),
      y: Number(((top - box.top) / box.height).toFixed(5)),
      w: Number(((right - left) / box.width).toFixed(5)),
      h: Number(((bottom - top) / box.height).toFixed(5))
    })
  }
  return mergeLineRects(raw)
}

export function collectContainerTextWithOffsets(container: HTMLElement): {
  fullText: string
  nodes: { node: Text; start: number; end: number }[]
} {
  const nodes: { node: Text; start: number; end: number }[] = []
  let fullText = ''
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement
      if (!parent || parent.closest('.omni-overlay-layer, .omni-selection-pill, .page-chip, script, style, defs, title, desc')) {
        return NodeFilter.FILTER_REJECT
      }
      return NodeFilter.FILTER_ACCEPT
    }
  })
  for (let current = walker.nextNode(); current; current = walker.nextNode()) {
    const t = current as Text
    const value = t.nodeValue || ''
    if (!value) continue
    const start = fullText.length
    fullText += value
    nodes.push({ node: t, start, end: fullText.length })
  }
  return { fullText, nodes }
}

export function extractRangeContext(range: Range, container: HTMLElement): {
  quote: string
  prefix: string
  suffix: string
} {
  const quote = range.toString().trim()
  if (!quote) return { quote: '', prefix: '', suffix: '' }
  try {
    const pre = document.createRange()
    pre.selectNodeContents(container)
    pre.setEnd(range.startContainer, range.startOffset)
    const prefixRaw = pre.toString().replace(/\s+/g, ' ').trimStart()
    const post = document.createRange()
    post.selectNodeContents(container)
    post.setStart(range.endContainer, range.endOffset)
    const suffixRaw = post.toString().replace(/\s+/g, ' ').trimEnd()
    return {
      quote,
      prefix: prefixRaw.slice(-32),
      suffix: suffixRaw.slice(0, 32)
    }
  } catch {
    return { quote, prefix: '', suffix: '' }
  }
}

export function findRangeInContainer(
  container: HTMLElement,
  quote: string,
  prefix: string,
  suffix: string
): Range | null {
  const trimmed = quote.trim()
  if (!trimmed) return null
  const { fullText, nodes } = collectContainerTextWithOffsets(container)
  if (!fullText) return null

  const findExact = (needle: string, from = 0) => fullText.indexOf(needle, from)
  let matchIndex = -1

  // Try exact match scored by prefix/suffix similarity first.
  const candidates: number[] = []
  for (let idx = findExact(trimmed); idx !== -1; idx = findExact(trimmed, idx + 1)) {
    candidates.push(idx)
    if (candidates.length > 50) break
  }
  if (candidates.length === 1) {
    matchIndex = candidates[0]
  } else if (candidates.length > 1) {
    let bestScore = -1
    for (const idx of candidates) {
      let score = 0
      if (prefix && fullText.slice(Math.max(0, idx - prefix.length), idx).includes(prefix.slice(-12))) score += 2
      if (suffix && fullText.slice(idx + trimmed.length, idx + trimmed.length + suffix.length).includes(suffix.slice(0, 12))) score += 2
      if (score > bestScore) {
        bestScore = score
        matchIndex = idx
      }
    }
  }

  let matchLen = trimmed.length
  if (matchIndex === -1) {
    // Whitespace-insensitive match fallback.
    const compactChars: { ch: string; rawIndex: number }[] = []
    for (let i = 0; i < fullText.length; i++) {
      const ch = fullText[i]
      if (!/\s/.test(ch)) compactChars.push({ ch, rawIndex: i })
    }
    const compactFull = compactChars.map(c => c.ch).join('')
    const compactNeedle = trimmed.replace(/\s+/g, '')
    if (!compactNeedle) return null
    const cIdx = compactFull.indexOf(compactNeedle)
    if (cIdx === -1) return null
    const startRaw = compactChars[cIdx].rawIndex
    const endRaw = compactChars[cIdx + compactNeedle.length - 1].rawIndex + 1
    matchIndex = startRaw
    matchLen = endRaw - startRaw
  }

  const endOffsetGlobal = matchIndex + matchLen
  const startNode = nodes.find(n => matchIndex >= n.start && matchIndex <= n.end)
  const endNode = nodes.find(n => endOffsetGlobal >= n.start && endOffsetGlobal <= n.end)
  if (!startNode || !endNode) return null

  const range = document.createRange()
  range.setStart(startNode.node, Math.max(0, matchIndex - startNode.start))
  range.setEnd(endNode.node, Math.max(0, endOffsetGlobal - endNode.start))
  return range
}
