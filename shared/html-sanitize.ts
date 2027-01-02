// Never give the browser the original markup, even in a detached document.
// Reconstruct only passive elements and explicitly permitted attributes.
const tags = new Set((
  'main header footer nav aside section article address div span p pre code kbd samp var ' +
  'h1 h2 h3 h4 h5 h6 hgroup blockquote q cite time abbr b bdi bdo br wbr hr strong em i u s ' +
  'small mark sub sup del ins ruby rt rp ol ul li dl dt dd figure figcaption picture img a ' +
  'table caption colgroup col thead tbody tfoot tr td th button label input textarea select option ' +
  'optgroup fieldset legend meter progress details summary form ' +
  'svg g path rect circle ellipse line polygon polyline text tspan defs clippath lineargradient radialgradient stop'
).split(' '))
const passive = new Set((
  'class id title role lang dir hidden alt width height colspan rowspan scope start reversed ' +
  'value placeholder checked selected disabled readonly min max step rows cols size open ' +
  'viewbox preserveaspectratio d x y x1 x2 y1 y2 cx cy r rx ry points transform opacity ' +
  'fill-rule fill-opacity stroke-width stroke-linecap stroke-linejoin stroke-opacity offset'
).split(' '))
const dataImage = /^data:image\/[\w.+-]+[;,]/i
const safeLink = /^(?:https?:\/\/|mailto:|#)/i

export function sanitizeCssText(css: string) {
  let blockedExternalCount = 0
  const block = () => { blockedExternalCount++; return 'none' }
  css = css.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, '')
    .replace(/@import\b[^;{}]*(?:;|$)/gi, () => { blockedExternalCount++; return '' })
    .replace(/(?:behavior|-moz-binding)\s*:[^;}]*|expression\s*\([^;}]*/gi, '')
    .replace(/url\s*\(\s*(?:"([^"]*)"|'([^']*)'|([^()'"\s]*))\s*\)/gi,
      (_, double, single, bare) => {
        const url = double ?? single ?? bare
        return (dataImage.test(url) || /^#[\w.-]+$/.test(url)) && !/["'()\\\r\n]/.test(url)
          ? `url("${url}")` : block()
      })
  // Fail closed on escaped identifiers, malformed URL tokens and functions
  // that can fetch bare strings (including image-set(var(--source))).
  const rest = css.replace(/url\("(?:data:image\/|#)[^"()]*"\)/gi, '')
  if (/\\|@import|(?:url|src|image|image-set|cross-fade|paint)\s*\(|(?:java|vb)script\s*:/i.test(rest)) {
    return { css: '', blockedExternalCount: blockedExternalCount + 1 }
  }
  return { css, blockedExternalCount }
}

function decode(value: string) {
  return value.replace(/&(?:#(x[\da-f]+|\d+);?|([a-z]+);)/gi, (entity, numeric, name) => {
    if (numeric) {
      const n = Number(numeric.replace(/^x/i, '0x'))
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '\uFFFD'
    }
    const entities: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: '\u00a0', colon: ':' }
    return Object.hasOwn(entities, name) ? entities[name] : entity
  })
}

function attr(name: string, value: string) {
  return ` ${name}="${value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}"`
}

function attributes(raw: string) {
  const values = new Map<string, string>()
  for (const m of raw.matchAll(/([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?/g)) {
    const key = m[1].toLowerCase()
    if (!values.has(key)) values.set(key, decode(m[2] ?? m[3] ?? m[4] ?? ''))
  }
  return values
}

export function sanitizeHtmlMarkup(rawHtml: string) {
  const styles: string[] = []
  let title = '', bodyClass = '', bodyStyle = '', bodyHtml = ''
  let blockedExternalCount = 0, strippedScripts = 0
  let head = false, body = false, finished = false
  const clean = (value: string) => {
    const result = sanitizeCssText(value)
    blockedExternalCount += result.blockedExternalCount
    return result.css
  }
  const tokens = /<!--[\s\S]*?(?:-->|$)|<![^>]*>|<(\/?)([a-z][\w:-]*)((?:[^"'<>]|"[^"]*"|'[^']*')*)>|[^<]+|</gi
  let token: RegExpExecArray | null
  while ((token = tokens.exec(rawHtml))) {
    const [raw, end, name, fields] = token
    if (!name) {
      if (!head && !finished && !raw.startsWith('<!')) bodyHtml += raw === '<' ? '&lt;' : raw
      continue
    }
    const tag = name.toLowerCase()
    if (tag === 'html') continue
    if (tag === 'head') { head = !end; continue }
    if (tag === 'body') {
      head = false
      if (end) { finished = true; continue }
      if (!body) {
        body = true
        bodyHtml = ''
        const attrs = attributes(fields)
        bodyClass = attrs.get('class') ?? ''
        bodyStyle = clean(attrs.get('style') ?? '')
      }
      continue
    }
    if (!end && /^(script|noscript|iframe|frameset|object|applet|audio|video|style|title|template)$/.test(tag)) {
      const close = new RegExp(`</${tag}\\s*>`, 'ig')
      close.lastIndex = tokens.lastIndex
      const match = close.exec(rawHtml)
      const content = rawHtml.slice(tokens.lastIndex, match?.index)
      tokens.lastIndex = match ? close.lastIndex : rawHtml.length
      if (tag === 'script') strippedScripts++
      if (tag === 'title' && !title) title = decode(content.trim())
      if (tag === 'style') styles.push(clean(content))
      continue
    }
    if (tag === 'link' && !end) {
      const attrs = attributes(fields)
      if (/\bstylesheet\b/i.test(attrs.get('rel') ?? '') && attrs.get('href')) blockedExternalCount++
      continue
    }
    if (head || finished || !tags.has(tag)) continue
    if (end) { bodyHtml += `</${tag}>`; continue }
    const attrs = attributes(fields)
    let output = '<' + tag
    for (const [key, value] of attrs) {
      const trimmed = value.trim()
      if (key === 'src' && tag === 'img') {
        if (dataImage.test(trimmed)) output += attr('src', trimmed)
        else if (trimmed) { output += ' data-omni-blocked-src="true"'; blockedExternalCount++ }
      } else if (key === 'href' && tag === 'a' && safeLink.test(trimmed)) {
        output += attr('data-external-href', trimmed)
      } else if (key === 'style') output += attr(key, clean(value))
      else if (key === 'type' && tag === 'input' && /^(text|checkbox|radio|range|number|button|email|search)$/i.test(value)) {
        output += attr(key, value)
      } else if (/^(fill|stroke|stop-color)$/.test(key) && /^(?:[\w#.,% ()-]+|url\(#[\w.-]+\))$/i.test(value) && !/url\s*\((?!#)/i.test(value)) {
        output += attr(key, value)
      } else if ((passive.has(key) || /^aria-[a-z-]+$/.test(key)) && !/(java|vb)script:/i.test(value.replace(/\s/g, ''))) {
        output += attr(key, value)
      }
    }
    if (tag === 'button') output += ' type="button"'
    bodyHtml += output + (/\/\s*$/.test(fields) ? '/>' : '>')
  }
  return { title, styles, bodyHtml, bodyClass, bodyStyle, blockedExternalCount, strippedScripts }
}

type Segment = { tag: string; id?: string; classes?: string[]; nthOfType?: number; siblingCount?: number }

function identifier(value: string) {
  return value.replace(/[^\w\u0080-\uFFFF-]|^\d|(?<=^-)\d|^-$/g, ch => '\\' + ch.charCodeAt(0).toString(16) + ' ')
}

// Segments arrive leaf first. An ID anchors the path without any ancestors.
export function buildCssSelector(segments: Segment[]): string {
  const path: string[] = []
  for (const { tag, id, classes, nthOfType, siblingCount } of segments.slice(0, 4)) {
    let part = tag.toLowerCase()
    if (id) { path.unshift(part + '#' + identifier(id)); break }
    const useful = classes?.filter(c => c && c.length <= 40 &&
      !/^(?:css-|jsx-|sc-|_[a-z0-9]+_|[a-f\d]{8,}$)|[a-f\d]{10,}$/i.test(c))
    for (const c of useful?.slice(0, 2) ?? []) part += '.' + identifier(c)
    if (nthOfType && (siblingCount ?? 1) > 1) part += `:nth-of-type(${nthOfType})`
    path.unshift(part)
  }
  return path.join(' > ')
}
