import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const ROOT = join(__dirname, '..')
const INDEX_HTML = readFileSync(join(ROOT, 'src/renderer/index.html'), 'utf8')
const CAPTURE_HTML = readFileSync(join(ROOT, 'src/renderer/capture.html'), 'utf8')
const MAIN_TS = readFileSync(join(ROOT, 'src/renderer/src/main.ts'), 'utf8')
const CAPTURE_TS = readFileSync(join(ROOT, 'src/renderer/src/capture/capture.ts'), 'utf8')

function headSection(html: string): string {
  const m = html.match(/<head>([\s\S]*?)<\/head>/i)
  if (!m) throw new Error('Missing <head> section')
  return m[1]
}

describe('startup FOUC prevention', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
    vi.clearAllMocks()
  })

  it('links styles.css directly in index.html head instead of importing it in main.ts', () => {
    const head = headSection(INDEX_HTML)
    expect(head).toMatch(/<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']\.\/src\/styles\.css["'][^>]*>/i)
    expect(MAIN_TS).not.toMatch(/import\s+['"]\.\/styles\.css['"]/)
  })

  it('links styles.css before capture.css directly in capture.html head instead of importing them in capture.ts', () => {
    const head = headSection(CAPTURE_HTML)
    const stylesRe = /<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']\.\/src\/styles\.css["'][^>]*>/i
    const captureRe = /<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']\.\/src\/capture\/capture\.css["'][^>]*>/i
    const stylesMatch = stylesRe.exec(head)
    const captureMatch = captureRe.exec(head)
    expect(stylesMatch).not.toBeNull()
    expect(captureMatch).not.toBeNull()
    expect(stylesMatch!.index).toBeLessThan(captureMatch!.index)
    expect(CAPTURE_TS).not.toMatch(/import\s+['"]\.\.\/styles\.css['"]/)
    expect(CAPTURE_TS).not.toMatch(/import\s+['"]\.\/capture\.css['"]/)
  })

  it.each([
    ['main preload', '../src/preload/index'],
    ['capture preload', '../src/preload/capture']
  ])('%s sets data-theme as soon as documentElement is inserted, before DOMContentLoaded', async (_name, modPath) => {
    vi.resetModules()
    const listeners = new Map<string, (...args: unknown[]) => void>()
    const doc: { documentElement: { dataset: Record<string, string> } | null } = { documentElement: null }
    let observerCb: (() => void) | null = null
    const observe = vi.fn()
    const disconnect = vi.fn()

    class FakeMutationObserver {
      constructor(cb: () => void) {
        observerCb = cb
      }
      observe = observe
      disconnect = disconnect
    }

    vi.stubGlobal('document', doc)
    vi.stubGlobal('MutationObserver', FakeMutationObserver)
    vi.stubGlobal('window', {
      addEventListener: vi.fn()
    })
    vi.doMock('electron', () => ({
      contextBridge: { exposeInMainWorld: vi.fn() },
      ipcRenderer: {
        sendSync: vi.fn((ch: string) => (ch === 'getResolvedTheme' ? 'dark' : undefined)),
        on: vi.fn((ch: string, cb: (...args: unknown[]) => void) => {
          listeners.set(ch, cb)
        }),
        send: vi.fn(),
        invoke: vi.fn()
      }
    }))

    await import(modPath)

    expect(observe).toHaveBeenCalledWith(doc, { childList: true })
    expect(observerCb).not.toBeNull()

    // Simulate HTML parser inserting <html> before DOMContentLoaded fires
    doc.documentElement = { dataset: {} }
    observerCb!()
    expect(doc.documentElement.dataset.theme).toBe('dark')
    expect(disconnect).toHaveBeenCalledTimes(1)

    // Live theme-changed updates apply immediately
    listeners.get('theme-changed')?.({}, 'light')
    expect(doc.documentElement.dataset.theme).toBe('light')
  })
})
