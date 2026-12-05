// Shared Mermaid helpers: case-insensitive language check and defense-in-depth SVG sanitizer.

const DANGEROUS_TAGS = new Set([
  'script',
  'iframe',
  'object',
  'embed',
  'applet',
  'base',
  'meta',
  'link',
  'form',
  'frame',
  'frameset',
  'template',
  'noscript',
  'foreignobject',
  'img',
  'video',
  'audio',
  'source',
  'track',
  'animate',
  'animatemotion',
  'animatetransform',
  'set'
])

const URL_ATTRS = new Set(['href', 'xlink:href', 'src', 'action', 'formaction', 'poster', 'data'])
const VALID_ATTR_NAME_RE = /^[a-zA-Z_:][a-zA-Z0-9_.:-]*$/

export function isMermaidLanguage(language: unknown): boolean {
  if (typeof language !== 'string') return false
  const tag = language.trim().match(/^\S+/)?.[0] ?? ''
  return tag.toLowerCase() === 'mermaid'
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    })
    .replace(/&#([0-9]+);?/g, (_, dec) => {
      const code = Number.parseInt(dec, 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    })
    .replace(/&(colon|newline|tab|amp|lt|gt|quot|apos);/gi, (full, name: string) => {
      const map: Record<string, string> = {
        colon: ':',
        newline: '\n',
        tab: '\t',
        amp: '&',
        lt: '<',
        gt: '>',
        quot: '"',
        apos: "'"
      }
      return map[name.toLowerCase()] ?? full
    })
}

function isSafeAttrUrl(tagName: string, rawVal: string): boolean {
  const decoded = decodeHtmlEntities(rawVal).replace(/[\u0000-\u0020]+/g, '')
  if (!decoded || decoded.startsWith('#')) return true
  if (tagName !== 'a') return false
  if (/^(?:javascript|vbscript|data|file):/i.test(decoded) || decoded.startsWith('//')) return false
  return /^(?:https?|mailto):/i.test(decoded)
}

function sanitizeAttrUrlRefs(val: string): string {
  return val.replace(/url\s*\(([^)]*)\)/gi, (full, inner: string) => {
    const cleaned = decodeHtmlEntities(inner)
      .trim()
      .replace(/^['"]|['"]$/g, '')
      .replace(/[\u0000-\u0020]+/g, '')
    return cleaned.startsWith('#') ? full : 'none'
  })
}

function sanitizeCssText(css: string): string {
  return sanitizeAttrUrlRefs(
    css
      .replace(/@import\b[^;]*(?:;|$)/gi, '')
      .replace(/expression\s*\([^)]*\)/gi, 'none')
      .replace(/(?:-moz-binding|behavior)\s*:[^;]*(?:;|$)/gi, '')
  ).replace(/</g, '')
}

function stripDangerousTagBlocks(input: string): string {
  let out = input
  let prev = ''
  const tagList = [...DANGEROUS_TAGS].join('|')
  const pairedRe = new RegExp(`<(${tagList})\\b[^>]*>[\\s\\S]*?<\\/\\1\\s*>`, 'gi')
  const singleRe = new RegExp(`<\\/?(${tagList})\\b[^>]*\\/?>`, 'gi')
  while (out !== prev) {
    prev = out
    out = out.replace(pairedRe, '').replace(singleRe, '')
  }
  return out
}

function escapeAttrValue(val: string): string {
  return val
    .replace(/&(?!(?:#\d+|#x[0-9a-f]+|[a-z]+);)/gi, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/"/g, '&quot;')
}

function sanitizeTagAttributes(tagName: string, rawAttrs: string): string {
  const parts: string[] = []
  let i = 0
  const n = rawAttrs.length

  while (i < n) {
    while (i < n && /\s/.test(rawAttrs[i])) i++
    if (i >= n) break
    const nameStart = i
    while (i < n && !/[\s=>]/.test(rawAttrs[i])) i++
    const attrName = rawAttrs.slice(nameStart, i)
    if (!attrName) {
      i++
      continue
    }
    const lowerName = attrName.toLowerCase()
    while (i < n && /\s/.test(rawAttrs[i])) i++

    let hasValue = false
    let value = ''
    if (i < n && rawAttrs[i] === '=') {
      hasValue = true
      i++
      while (i < n && /\s/.test(rawAttrs[i])) i++
      if (i < n && (rawAttrs[i] === '"' || rawAttrs[i] === "'")) {
        const quote = rawAttrs[i++]
        const valStart = i
        while (i < n && rawAttrs[i] !== quote) i++
        value = rawAttrs.slice(valStart, i)
        if (i < n && rawAttrs[i] === quote) i++
      } else {
        const valStart = i
        while (i < n && !/[\s>]/.test(rawAttrs[i])) i++
        value = rawAttrs.slice(valStart, i)
      }
    }

    if (!VALID_ATTR_NAME_RE.test(attrName)) continue
    if (/^on[a-z0-9_-]*$/i.test(lowerName)) continue
    if (URL_ATTRS.has(lowerName) && !isSafeAttrUrl(tagName, value)) continue
    if (lowerName === 'style') {
      value = sanitizeCssText(value)
    } else if (/url\s*\(/i.test(value)) {
      value = sanitizeAttrUrlRefs(value)
    }

    parts.push(hasValue ? `${attrName}="${escapeAttrValue(value)}"` : attrName)
  }

  return parts.length ? ' ' + parts.join(' ') : ''
}

function findTagEnd(s: string, start: number): number {
  let quote: '"' | "'" | null = null
  let expectValueQuote = false
  let inUnquotedValue = false
  for (let i = start + 1; i < s.length; i++) {
    const ch = s[i]
    if (quote) {
      if (ch === quote) quote = null
      continue
    }
    if (ch === '>') return i
    if (expectValueQuote) {
      if (/\s/.test(ch)) continue
      expectValueQuote = false
      if (ch === '"' || ch === "'") {
        quote = ch
        continue
      }
      inUnquotedValue = true
      continue
    }
    if (inUnquotedValue) {
      if (/\s/.test(ch)) inUnquotedValue = false
      continue
    }
    if (ch === '=') expectValueQuote = true
  }
  return -1
}

function extractFirstRootSvg(raw: string): string | null {
  const startMatch = /<svg(?=[\s/>])/i.exec(raw)
  if (!startMatch) return null
  const start = startMatch.index
  let depth = 0
  let i = start

  while (i < raw.length) {
    const lt = raw.indexOf('<', i)
    if (lt < 0) break

    if (raw.startsWith('<!--', lt)) {
      const commentEnd = raw.indexOf('-->', lt + 4)
      if (commentEnd < 0) return null
      i = commentEnd + 3
      continue
    }

    const gt = findTagEnd(raw, lt)
    if (gt < 0) return null

    const tagSlice = raw.slice(lt, gt + 1)
    if (/^<\/svg\s*>$/i.test(tagSlice)) {
      depth--
      if (depth === 0) return raw.slice(start, gt + 1)
      if (depth < 0) return null
      i = gt + 1
      continue
    }

    const selfClosing = tagSlice.slice(1, -1).trimEnd().endsWith('/')
    if (/^<svg(?=[\s/>])/i.test(tagSlice)) {
      if (!selfClosing) depth++
      else if (depth === 0) return tagSlice
      i = gt + 1
      continue
    }

    if (!selfClosing) {
      const rawTagMatch = /^<(script|style)(?=[\s/>])/i.exec(tagSlice)
      if (rawTagMatch) {
        const closeRe = new RegExp(`<\\/${rawTagMatch[1]}\\s*>`, 'i')
        const closeMatch = closeRe.exec(raw.slice(gt + 1))
        if (!closeMatch) return null
        i = gt + 1 + closeMatch.index + closeMatch[0].length
        continue
      }
    }

    i = gt + 1
  }

  return null
}

function sanitizeTags(svg: string): string {
  let out = ''
  let i = 0
  while (i < svg.length) {
    const lt = svg.indexOf('<', i)
    if (lt < 0) {
      out += svg.slice(i)
      break
    }
    out += svg.slice(i, lt)

    if (svg.startsWith('<!--', lt)) {
      const end = svg.indexOf('-->', lt + 4)
      i = end < 0 ? svg.length : end + 3
      continue
    }

    const gt = findTagEnd(svg, lt)
    if (gt < 0) break

    const rawTag = svg.slice(lt + 1, gt).trim()
    if (!rawTag) {
      i = gt + 1
      continue
    }

    if (rawTag.startsWith('/')) {
      const closeName = rawTag.slice(1).trim().split(/\s+/)[0]?.toLowerCase() ?? ''
      if (!DANGEROUS_TAGS.has(closeName) && /^[a-z][a-z0-9:-]*$/i.test(closeName)) {
        out += `</${closeName}>`
      }
      i = gt + 1
      continue
    }

    const selfClosing = rawTag.endsWith('/')
    const body = selfClosing ? rawTag.slice(0, -1).trimEnd() : rawTag
    const nameMatch = /^([a-zA-Z][a-zA-Z0-9:-]*)([\s\S]*)$/.exec(body)
    if (!nameMatch) {
      i = gt + 1
      continue
    }

    const tagName = nameMatch[1]
    const lowerTag = tagName.toLowerCase()
    const rawAttrs = nameMatch[2]

    if (DANGEROUS_TAGS.has(lowerTag)) {
      i = gt + 1
      continue
    }

    const cleanAttrs = sanitizeTagAttributes(lowerTag, rawAttrs)
    if (lowerTag === 'style' && !selfClosing) {
      const closeIdx = svg.slice(gt + 1).search(/<\/style\s*>/i)
      if (closeIdx < 0) {
        i = gt + 1
        continue
      }
      const cssStart = gt + 1
      const cssEnd = cssStart + closeIdx
      const cleanCss = sanitizeCssText(svg.slice(cssStart, cssEnd))
      const closeTagEnd = svg.indexOf('>', cssEnd)
      out += `<style${cleanAttrs}>${cleanCss}</style>`
      i = closeTagEnd < 0 ? svg.length : closeTagEnd + 1
      continue
    }

    out += `<${tagName}${cleanAttrs}${selfClosing ? '/>' : '>'}`
    i = gt + 1
  }
  return out
}

/**
 * Defense-in-depth sanitizer for rendered Mermaid SVGs.
 * Extracts the single first root `<svg>...</svg>`, drops scripts/foreignObject/media/active tags,
 * event handlers, malformed attributes, and unsafe URIs, and returns `null` if no valid `<svg>` root exists.
 */
export function sanitizeMermaidSvg(raw: string): string | null {
  if (typeof raw !== 'string') return null
  const rootSvg = extractFirstRootSvg(raw)
  if (!rootSvg) return null

  const stripped = stripDangerousTagBlocks(rootSvg)
  const sanitized = sanitizeTags(stripped).trim()
  if (!/^<svg(?=[\s/>])/i.test(sanitized) || (!/<\/svg>$/i.test(sanitized) && !/^<svg\b[^>]*\/>$/i.test(sanitized))) {
    return null
  }
  return sanitized
}
