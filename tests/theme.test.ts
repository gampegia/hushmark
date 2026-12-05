import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_THEME, THEME_MODES, WINDOW_BG, isThemeMode, normalizeTheme, windowBackground } from '../src/shared/theme'

const ROOT = join(__dirname, '..')
const STYLES_CSS = readFileSync(join(ROOT, 'src/renderer/src/styles.css'), 'utf8')
const CAPTURE_CSS = readFileSync(join(ROOT, 'src/renderer/src/capture/capture.css'), 'utf8')
const INDEX_HTML = readFileSync(join(ROOT, 'src/renderer/index.html'), 'utf8')
const CAPTURE_HTML = readFileSync(join(ROOT, 'src/renderer/capture.html'), 'utf8')

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

/** Finds the balanced `{ ... }` body starting at `openBraceIndex` (returns end index inclusive). */
function matchingBrace(text: string, openBraceIndex: number): number {
  let depth = 0
  for (let i = openBraceIndex; i < text.length; i++) {
    if (text[i] === '{') depth++
    else if (text[i] === '}') {
      depth--
      if (depth === 0) return i
    }
  }
  throw new Error('Unbalanced braces in CSS')
}

function extractTokens(block: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    out[m[1]] = m[2].trim()
  }
  return out
}

function extractLightAndDarkBlocks(css: string): { lightBlock: string; darkBlock: string; rest: string } {
  const clean = stripComments(css)
  const ranges: Array<[number, number]> = []

  // Top-level :root[data-theme='dark'] { ... }
  let darkBlock = ''
  const darkRe = /:root\[data-theme=['"]dark['"]\]\s*\{/g
  let dm: RegExpExecArray | null
  while ((dm = darkRe.exec(clean))) {
    const start = dm.index
    const open = dm.index + dm[0].length - 1
    const end = matchingBrace(clean, open)
    darkBlock += clean.slice(open + 1, end)
    ranges.push([start, end + 1])
  }

  // Top-level :root { ... }
  let lightBlock = ''
  const rootRe = /:root\s*\{/g
  let rm: RegExpExecArray | null
  while ((rm = rootRe.exec(clean))) {
    const start = rm.index
    if (ranges.some(([a, b]) => start >= a && start < b)) continue
    const open = rm.index + rm[0].length - 1
    const end = matchingBrace(clean, open)
    lightBlock += clean.slice(open + 1, end)
    ranges.push([start, end + 1])
  }

  ranges.sort((a, b) => a[0] - b[0])
  let rest = ''
  let cursor = 0
  for (const [a, b] of ranges) {
    rest += clean.slice(cursor, a)
    cursor = b
  }
  rest += clean.slice(cursor)
  return { lightBlock, darkBlock, rest }
}

function parseHex(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '')
  const full = clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean
  if (!/^[0-9a-f]{6}$/i.test(full)) throw new Error(`Expected 6-digit hex color, got "${hex}"`)
  const n = parseInt(full, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function luminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = luminance(fgHex)
  const l2 = luminance(bgHex)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

const HARDCODED_COLOR_RE =
  /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch)\s*\(|(?<![-\w])(?:white|black|red|blue|green|yellow|orange|purple|pink|gray|grey|silver|maroon|navy|teal|aqua|olive|lime|fuchsia)(?![-\w])/i

function findHardcodedColors(css: string): string[] {
  const { rest } = extractLightAndDarkBlocks(css)
  const offenders: string[] = []
  // Check every CSS property value (text between ":" and ";" or "}")
  for (const m of rest.matchAll(/([a-z-]+)\s*:\s*([^;{}]+)(?=[;}])/gi)) {
    const prop = m[1].trim()
    const val = m[2].trim()
    if (HARDCODED_COLOR_RE.test(val)) offenders.push(`${prop}: ${val}`)
  }
  return offenders
}

describe('theme helpers', () => {
  it('defines system, light and dark modes with system as default', () => {
    expect(THEME_MODES).toEqual(['system', 'light', 'dark'])
    expect(DEFAULT_THEME).toBe('system')
  })

  it('validates and normalizes theme modes', () => {
    expect(isThemeMode('system')).toBe(true)
    expect(isThemeMode('light')).toBe(true)
    expect(isThemeMode('dark')).toBe(true)
    for (const bad of ['', 'auto', 'DARK', null, undefined, 1, {}, true]) {
      expect(isThemeMode(bad)).toBe(false)
      expect(normalizeTheme(bad)).toBe('system')
    }
    expect(normalizeTheme('dark')).toBe('dark')
    expect(normalizeTheme('light')).toBe('light')
  })

  it('maps nativeTheme dark flag to exact window background colors matching CSS tokens', () => {
    const { lightBlock, darkBlock } = extractLightAndDarkBlocks(STYLES_CSS)
    const light = extractTokens(lightBlock)
    const dark = extractTokens(darkBlock)
    expect(windowBackground(false)).toBe(WINDOW_BG.light)
    expect(windowBackground(true)).toBe(WINDOW_BG.dark)
    expect(WINDOW_BG.light).toBe(light['--bg'])
    expect(WINDOW_BG.dark).toBe(dark['--bg'])
  })
})

describe('CSS theme tokens and dark-mode audit', () => {
  it('declares color-scheme meta in both HTML entries and light/dark color-scheme in styles.css', () => {
    expect(INDEX_HTML).toContain('<meta name="color-scheme" content="light dark" />')
    expect(CAPTURE_HTML).toContain('<meta name="color-scheme" content="light dark" />')
    const { lightBlock, darkBlock } = extractLightAndDarkBlocks(STYLES_CSS)
    expect(lightBlock).toMatch(/color-scheme\s*:\s*light\s*;/)
    expect(darkBlock).toMatch(/color-scheme\s*:\s*dark\s*;/)
  })

  it('overrides TipTap gapcursor color, scrollbar corner and interactive hint contrast', () => {
    expect(STYLES_CSS).toMatch(/\.tiptap\s+\.ProseMirror-gapcursor::after\s*\{[^}]*border-top-color\s*:\s*var\(--text\)/)
    expect(STYLES_CSS).toMatch(/::-webkit-scrollbar-corner\s*\{[^}]*background\s*:\s*transparent/)
    expect(STYLES_CSS).toMatch(/\.menu-item:hover\s+\.menu-hint,\s*\.menu-item\.focus\s+\.menu-hint,\s*\.menu-item:active\s+\.menu-hint\s*\{\s*color\s*:\s*var\(--text-muted\)/)
    expect(STYLES_CSS).toMatch(/\.lp-row:hover\s+\.lp-hint,\s*\.lp-row\.focus\s+\.lp-hint,\s*\.lp-row:active\s+\.lp-hint\s*\{\s*color\s*:\s*var\(--text-muted\)/)
  })

  it('has zero hardcoded colors outside :root and :root[data-theme="dark"] in styles.css and capture.css', () => {
    expect(findHardcodedColors(STYLES_CSS)).toEqual([])
    expect(findHardcodedColors(CAPTURE_CSS)).toEqual([])
  })

  it('keeps dark surfaces on a strictly monotonic luminance elevation ladder', () => {
    const { darkBlock } = extractLightAndDarkBlocks(STYLES_CSS)
    const dark = extractTokens(darkBlock)
    const ladder = ['--bg-sidebar', '--bg', '--bg-elevated', '--bg-subtle', '--bg-hover'] as const
    const lums = ladder.map((k) => {
      expect(dark[k], `missing dark token ${k}`).toBeDefined()
      return luminance(dark[k])
    })
    for (let i = 1; i < lums.length; i++) {
      expect(lums[i], `${ladder[i]} should be brighter than ${ladder[i - 1]}`).toBeGreaterThan(lums[i - 1])
    }
  })

  it('meets WCAG 2.1 AA (>= 4.5:1) for every dark-mode foreground/background pair', () => {
    const { darkBlock } = extractLightAndDarkBlocks(STYLES_CSS)
    const d = extractTokens(darkBlock)
    const pairs: Array<[string, string]> = [
      ['--text', '--bg'],
      ['--text', '--bg-sidebar'],
      ['--text', '--bg-elevated'],
      ['--text', '--bg-subtle'],
      ['--text', '--bg-hover'],
      ['--text', '--highlight'],
      ['--text', '--code-bg'],
      ['--text', '--math-edit-bg'],
      ['--text-muted', '--bg'],
      ['--text-muted', '--bg-sidebar'],
      ['--text-muted', '--bg-elevated'],
      ['--text-muted', '--bg-subtle'],
      ['--text-muted', '--bg-hover'],
      ['--text-muted', '--bg-active'],
      ['--text-faint', '--bg'],
      ['--text-faint', '--bg-sidebar'],
      ['--text-faint', '--bg-elevated'],
      ['--accent', '--bg'],
      ['--accent', '--bg-active'],
      ['--accent', '--accent-soft'],
      ['--accent-hover', '--bg-active'],
      ['--on-accent', '--accent-solid'],
      ['--on-accent', '--accent-solid-hover'],
      ['--danger', '--bg'],
      ['--danger', '--bg-elevated'],
      ['--danger', '--bg-hover'],
      ['--danger-hover', '--bg-sidebar'],
      ['--on-danger', '--danger-solid'],
      ['--on-danger', '--danger-solid-hover'],
      ['--toast-text', '--toast-bg'],
      ['--code-keyword', '--code-bg'],
      ['--code-function', '--code-bg'],
      ['--code-type', '--code-bg'],
      ['--code-attr', '--code-bg'],
      ['--code-string', '--code-bg'],
      ['--code-number', '--code-bg'],
      ['--code-comment', '--code-bg'],
      ['--code-meta', '--code-bg'],
      ['--raw-text', '--raw-bg'],
      ['--raw-text', '--bg'],
      ['--math-error', '--bg'],
      ['--math-error', '--math-edit-bg'],
      ['--callout-note', '--callout-note-bg'],
      ['--callout-tip', '--callout-tip-bg'],
      ['--callout-important', '--callout-important-bg'],
      ['--callout-warning', '--callout-warning-bg'],
      ['--callout-caution', '--callout-caution-bg'],
      ['--callout-other', '--callout-other-bg'],
      ['--text', '--callout-note-bg'],
      ['--text', '--callout-tip-bg'],
      ['--text', '--callout-important-bg'],
      ['--text', '--callout-warning-bg'],
      ['--text', '--callout-caution-bg'],
      ['--text', '--callout-other-bg'],
      ['--diff-add', '--diff-add-bg'],
      ['--diff-del', '--diff-del-bg'],
      ['--text', '--diff-add-bg'],
      ['--text', '--diff-del-bg']
    ]

    for (const [fg, bg] of pairs) {
      expect(d[fg], `missing dark token ${fg}`).toBeDefined()
      expect(d[bg], `missing dark token ${bg}`).toBeDefined()
      const ratio = contrastRatio(d[fg], d[bg])
      expect(ratio, `${fg} (${d[fg]}) on ${bg} (${d[bg]}) = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5)
    }
  })
})
