import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { clearKatexCssCache, loadKatexCss } from '../src/main/katex-assets'

describe('katex-assets', () => {
  it('loads katex.min.css, strips .woff/.ttf fallbacks, and inlines all 20 .woff2 fonts as base64', () => {
    clearKatexCssCache()
    const css = loadKatexCss()
    expect(css).toContain('.katex{')
    expect(css).toContain('@font-face')
    const dataUrls = css.match(/url\(data:font\/woff2;base64,[A-Za-z0-9+/=]+\)/g) ?? []
    expect(dataUrls).toHaveLength(20)
    expect(css).not.toContain('url(fonts/')
    expect(css).not.toContain('format("woff")')
    expect(css).not.toContain('format("truetype")')
    expect(loadKatexCss()).toBe(css)
  })

  it('throws a clear error when katex directory is missing', () => {
    const emptyDir = mkdtempSync(join(tmpdir(), 'hushmark-katex-missing-'))
    try {
      expect(() => loadKatexCss(emptyDir)).toThrow(/katex\.min\.css/i)
    } finally {
      rmSync(emptyDir, { recursive: true, force: true })
    }
  })
})
