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
  'animate',
  'animatemotion',
  'animatetransform',
  'set'
])

const URL_ATTRS = new Set(['href', 'xlink:href', 'src', 'action', 'formaction', 'poster', 'data'])
const LOCAL_ONLY_URL_TAGS = new Set(['use', 'image', 'feimage'])

export function isMermaidLanguage(language: unknown): boolean {
  return typeof language === 'string' && language.toLowerCase() === 'mermaid'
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
  if (/^(?:javascript|vbscript|data|file):/i.test(decoded)) return false
  if (LOCAL_ONLY_URL_TAGS.has(tagName)) return false
  if (decoded.startsWith('//')) return false
  if (/^[a-z][a-z0-9+.-]*:/i.test(decoded)) {
    return /^(?:https?|mailto):/i.test(decoded)
  }
  return false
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

function sanitizeAttrUrlRefs(val: string): string {
  return val.replace(/url\s*\(([^)]*)\)/gi, (full, inner: string) => {
    const cleaned = decodeHtmlEntities(inner)
      .trim()
      .replace(/^['"]|['"]$/g, '')
      .replace(/[\u0000-\u0020]+/g, '')
    return cleaned.startsWith('#') ? full : 'none'
  })
}

function sanitizeTagAttributes(tagName: string, rawAttrs: string): string {
  const parts: string[] = []
  let i = 0
  const n = rawAttrs.length

  while (i < n) {
    while (i < n && /\s/.test(rawAttrs[i])) i++
    if (i >= n) break
    const nameStart = i
    while (i < n && !/[\s=/>]/.test(rawAttrs[i])) i++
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
  for (let i = start + 1; i < s.length; i++) {
    const ch = s[i]
    if (quote) {
      if (ch === quote) quote = null
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (ch === '>') {
      return i
    }
  }
  return -1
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
 * Extracts the root `<svg>...</svg>`, drops scripts/active tags/event handlers/unsafe URIs,
 * and returns `null` if no valid `<svg>` root exists.
 */
export function sanitizeMermaidSvg(raw: string): string | null {
  if (typeof raw !== 'string') return null
  const start = raw.search(/<svg\b/i)
  if (start < 0) return null
  const slice = raw.slice(start)
  const endMatch = /<\/svg\s*>/gi
  let lastEnd = -1
  for (let m = endMatch.exec(slice); m; m = endMatch.exec(slice)) {
    lastEnd = m.index + m[0].length
  }
  if (lastEnd < 0) return null

  const rootSvg = slice.slice(0, lastEnd)
  const stripped = stripDangerousTagBlocks(rootSvg)
  const sanitized = sanitizeTags(stripped).trim()
  if (!/^<svg\b/i.test(sanitized) || !/<\/svg>$/i.test(sanitized)) return null
  return sanitized
}
