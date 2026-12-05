// @vitest-environment happy-dom
// Mermaid diagrams: shared sanitizer, fence collection, editor NodeView UX, theme sync, and export pipeline.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import { closeHistory } from '@tiptap/pm/history'
import { NodeSelection } from '@tiptap/pm/state'
import type { NoteData } from '../src/shared/api'

const electronMock = vi.hoisted(() => {
  const state = {
    windows: [] as any[],
    onBeforeRequestHandler: null as null | ((details: { url: string }, cb: (res: { cancel?: boolean }) => void) => void),
    loadError: null as Error | null,
    onLoadFile: null as null | ((filePath: string) => void),
    execResult: [] as Array<string | null>,
    execDelayMs: 0
  }
  return state
})

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  class FakeWebContents extends EventEmitter {
    setWindowOpenHandler = vi.fn()
    executeJavaScript = vi.fn(async () => {
      if (electronMock.execDelayMs > 0) {
        await new Promise((r) => setTimeout(r, electronMock.execDelayMs))
      }
      return electronMock.execResult
    })
  }
  class FakeBrowserWindow extends EventEmitter {
    opts: any
    webContents = new FakeWebContents()
    destroyed = false
    constructor(opts: any) {
      super()
      this.opts = opts
      electronMock.windows.push(this)
    }
    loadFile = vi.fn(async (filePath: string) => {
      electronMock.onLoadFile?.(filePath)
      if (electronMock.loadError) throw electronMock.loadError
    })
    isDestroyed = () => this.destroyed
    destroy = vi.fn(() => {
      this.destroyed = true
    })
  }
  return {
    BrowserWindow: FakeBrowserWindow,
    session: {
      fromPartition: vi.fn(() => ({
        webRequest: {
          onBeforeRequest: vi.fn((fn: typeof electronMock.onBeforeRequestHandler) => {
            electronMock.onBeforeRequestHandler = fn
          })
        }
      }))
    }
  }
})

vi.hoisted(() => Object.defineProperty(document, 'compatMode', { value: 'CSS1Compat', configurable: true }))

import { isMermaidLanguage, sanitizeMermaidSvg } from '../src/shared/mermaid'
import { createExtensions } from '../src/renderer/src/editor/extensions'
import { exportNoteToHtml } from '../src/main/export-html'
import { buildMergedFolderPdfHtml, exportFolderToHtmlTree } from '../src/main/export-folder'
import { collectMermaidBlocks, collectMermaidBlocksFromNotes, renderMermaidSvgs, resolveMermaidScriptPath } from '../src/main/export-mermaid'
import type { FolderSnapshot } from '../src/main/vault'

const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms))
const escapeXml = (s: string): string =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const fakeSvg = (src: string, theme: 'light' | 'dark' = 'light'): string =>
  `<svg data-theme="${theme}" viewBox="0 0 100 40"><text>${escapeXml(src)}</text></svg>`

function makeNote(over: Partial<NoteData> = {}): NoteData {
  return {
    path: 'Work/Mermaid.md',
    id: '01JC8ZK4M2X7Q9',
    title: 'Diagramme',
    created: '2026-11-06T14:32:00+01:00',
    updated: '2026-11-06T15:10:00+01:00',
    body: '',
    ...over
  }
}

const editors: Editor[] = []
const hosts: HTMLElement[] = []
const tempDirs: string[] = []

function mountMermaidEditor(
  md: string,
  renderMermaid: (source: string, theme: 'light' | 'dark') => Promise<string> = async (src, theme) => fakeSvg(src, theme)
): { editor: Editor; host: HTMLElement } {
  const host = document.createElement('div')
  document.body.append(host)
  hosts.push(host)
  const editor = new Editor({
    element: host,
    extensions: createExtensions({ renderMermaid })
  })
  editors.push(editor)
  editor.commands.setContent(md, { contentType: 'markdown' })
  return { editor, host }
}

beforeEach(() => {
  delete document.documentElement.dataset.theme
  electronMock.windows = []
  electronMock.onBeforeRequestHandler = null
  electronMock.loadError = null
  electronMock.onLoadFile = null
  electronMock.execResult = []
  electronMock.execDelayMs = 0
})

afterEach(() => {
  for (const ed of editors.splice(0)) ed.destroy()
  for (const h of hosts.splice(0)) h.remove()
  for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true })
  vi.restoreAllMocks()
})

describe('isMermaidLanguage & sanitizeMermaidSvg', () => {
  it('matches mermaid case-insensitively and rejects non-mermaid tags', () => {
    expect(isMermaidLanguage('mermaid')).toBe(true)
    expect(isMermaidLanguage('Mermaid')).toBe(true)
    expect(isMermaidLanguage('MERMAID')).toBe(true)
    expect(isMermaidLanguage(null)).toBe(false)
    expect(isMermaidLanguage(undefined)).toBe(false)
    expect(isMermaidLanguage('')).toBe(false)
    expect(isMermaidLanguage('python')).toBe(false)
    expect(isMermaidLanguage('mermaid-js')).toBe(false)
  })

  it('strips scripts, active elements, event handlers, unsafe URIs, and external CSS URLs while keeping valid SVG', () => {
    const dirty = [
      '<!-- noise -->',
      '<svg id="m1" xmlns="http://www.w3.org/2000/svg" onload="alert(1)" ONCLICK=alert(2)>',
      '<style>@import url("https://evil.com/x.css"); .a > rect { fill: #fff; background: url(https://evil.com/bg.png); }</style>',
      '<script>alert(1)</script>',
      '<scr<script>ipt>alert(2)</script>',
      '<iframe src="https://evil.com"></iframe>',
      '<g onclick="steal(1)" onmouseover="if (a>b) alert(1)">',
      '<path d="M0 0 L10 10" marker-end="url(#arrow-1)" />',
      '<a href="&#x6a;avascript:alert(1)" xlink:href="java\nscript:alert(2)"><text>Bad</text></a>',
      '<a href="#section-1"><text>Ok</text></a>',
      '<use href="https://evil.com/x.svg#a" />',
      '<animate attributeName="href" onbegin="alert(1)" />',
      '</g></svg>',
      '<script>trailing()</script>'
    ].join('')

    const clean = sanitizeMermaidSvg(dirty)
    expect(clean).not.toBeNull()
    expect(clean!.startsWith('<svg')).toBe(true)
    expect(clean!.endsWith('</svg>')).toBe(true)
    expect(clean!.toLowerCase()).not.toContain('<script')
    expect(clean!.toLowerCase()).not.toContain('<iframe')
    expect(clean!.toLowerCase()).not.toContain('onload')
    expect(clean!.toLowerCase()).not.toContain('onclick')
    expect(clean!.toLowerCase()).not.toContain('onmouseover')
    expect(clean!.toLowerCase()).not.toContain('onbegin')
    expect(clean!.toLowerCase()).not.toContain('javascript:')
    expect(clean!.toLowerCase()).not.toContain('@import')
    expect(clean!.toLowerCase()).not.toContain('https://evil.com')
    expect(clean).toContain('marker-end="url(#arrow-1)"')
    expect(clean).toContain('href="#section-1"')
    expect(clean).toContain('.a > rect')
  })

  it('returns null when no <svg> root exists', () => {
    expect(sanitizeMermaidSvg('')).toBeNull()
    expect(sanitizeMermaidSvg('<script>alert(1)</script>')).toBeNull()
    expect(sanitizeMermaidSvg('<div>not svg</div>')).toBeNull()
  })
})

describe('collectMermaidBlocks', () => {
  it('extracts deduplicated mermaid blocks matching export-html fence rules and skips empty/raw/math blocks', () => {
    const md = [
      '```mermaid',
      'graph TD; A-->B',
      '```',
      '',
      '```Mermaid',
      'sequenceDiagram',
      '  Alice->>Bob: Hi',
      '```',
      '',
      '~~~mermaid',
      'graph TD; A-->B',
      '~~~',
      '',
      '```mermaid',
      '',
      '```',
      '',
      '```python',
      'print("hi")',
      '```',
      '',
      '> [!NOTE]',
      '> ```mermaid',
      '> pie',
      '>   "A" : 10',
      '> ```',
      '',
      '<div>',
      '```mermaid',
      'graph TD; Raw-->Skip',
      '```',
      '</div>',
      '',
      '$$',
      '```mermaid',
      'graph TD; Math-->Skip',
      '```',
      '$$'
    ].join('\n')

    expect(collectMermaidBlocks(md)).toEqual([
      'graph TD; A-->B',
      'sequenceDiagram\n  Alice->>Bob: Hi',
      'pie\n  "A" : 10'
    ])
  })

  it('returns empty array when note has no non-empty mermaid blocks', () => {
    expect(collectMermaidBlocks('Plain text\n\n```js\nconst x = 1\n```')).toEqual([])
    expect(collectMermaidBlocks('```mermaid\n   \n```')).toEqual([])
  })

  it('deduplicates across multiple notes in collectMermaidBlocksFromNotes', () => {
    const notes = [
      makeNote({ path: 'A.md', body: '```mermaid\ngraph TD; A-->B\n```' }),
      makeNote({ path: 'B.md', body: '```mermaid\ngraph TD; A-->B\n```\n\n```mermaid\npie\n  "X": 1\n```' })
    ]
    expect(collectMermaidBlocksFromNotes(notes)).toEqual(['graph TD; A-->B', 'pie\n  "X": 1'])
  })
})

describe('Mermaid editor NodeView', () => {
  it('renders valid diagram in preview mode and preserves exact ```Mermaid casing', async () => {
    const render = vi.fn(async (src: string, theme: 'light' | 'dark') => fakeSvg(src, theme))
    const { editor, host } = mountMermaidEditor('```Mermaid\ngraph TD; A-->B\n```', render)
    await tick(10)

    expect(render).toHaveBeenCalledWith('graph TD; A-->B', 'light')
    const block = host.querySelector('.mermaid-block') as HTMLElement
    expect(block).not.toBeNull()
    expect(block.classList.contains('mermaid-ready')).toBe(true)
    expect(block.classList.contains('mermaid-editing')).toBe(false)
    expect(block.classList.contains('mermaid-error')).toBe(false)

    const preview = block.querySelector('.mermaid-preview') as HTMLElement
    const source = block.querySelector('.mermaid-source') as HTMLElement
    const hint = block.querySelector('.mermaid-hint') as HTMLElement
    expect(preview.hidden).toBe(false)
    expect(preview.querySelector('svg')?.textContent).toBe('graph TD; A-->B')
    expect(source.hidden).toBe(true)
    expect(hint.hidden).toBe(true)
    expect(source.querySelector('code')?.className).toBe('language-Mermaid')
    expect(editor.getMarkdown().trim()).toBe('```Mermaid\ngraph TD; A-->B\n```')
  })

  it('switches cleanly between standard codeBlock and Mermaid NodeView on language updates and blur', async () => {
    const render = vi.fn(async (src: string, theme: 'light' | 'dark') => fakeSvg(src, theme))
    const { editor, host } = mountMermaidEditor('```python\ngraph TD; A-->B\n```', render)
    await tick(10)
    expect(host.querySelector('.mermaid-block')).toBeNull()

    editor.commands.setTextSelection(2)
    editor.commands.updateAttributes('codeBlock', { language: 'mermaid' })
    await tick(10)
    const block = host.querySelector('.mermaid-block') as HTMLElement
    expect(block).not.toBeNull()
    expect(block.classList.contains('mermaid-editing')).toBe(true)

    // Leaving via blur closes edit mode and renders preview
    editor.view.dom.dispatchEvent(new FocusEvent('blur'))
    await tick(10)
    expect(block.classList.contains('mermaid-editing')).toBe(false)
    expect(block.classList.contains('mermaid-ready')).toBe(true)
    expect(host.querySelector('.mermaid-preview svg')?.textContent).toBe('graph TD; A-->B')

    // Changing language back to python restores plain <pre><code>
    editor.commands.updateAttributes('codeBlock', { language: 'python' })
    await tick(10)
    expect(host.querySelector('.mermaid-block')).toBeNull()
    expect(host.querySelector('pre code')?.className).toBe('language-python')
  })

  it('leaves non-mermaid code blocks untouched without .mermaid-block', async () => {
    const render = vi.fn(async () => '<svg></svg>')
    const { host } = mountMermaidEditor('```python\ndef f():\n    return 1\n```\n\n```\nplain\n```', render)
    await tick(10)
    expect(render).not.toHaveBeenCalled()
    expect(host.querySelector('.mermaid-block')).toBeNull()
    expect(host.querySelectorAll('pre code')).toHaveLength(2)
  })

  it('clicks to edit real ProseMirror code content, supports native undo, and returns to preview on leave', async () => {
    const render = vi.fn(async (src: string) => fakeSvg(src))
    const { editor, host } = mountMermaidEditor('```mermaid\ngraph TD; A-->B\n```\n\nNachbarabsatz', render)
    await tick(10)

    const block = host.querySelector('.mermaid-block') as HTMLElement
    const preview = block.querySelector('.mermaid-preview') as HTMLElement
    const source = block.querySelector('.mermaid-source') as HTMLElement

    // Click preview -> enters edit mode
    preview.click()
    expect(block.classList.contains('mermaid-editing')).toBe(true)
    expect(preview.hidden).toBe(true)
    expect(source.hidden).toBe(false)

    // Edit content directly in ProseMirror codeBlock
    editor.view.dispatch(closeHistory(editor.state.tr))
    const { from } = editor.state.selection
    editor.commands.insertContentAt(from, '\n  B-->C')
    expect(editor.getMarkdown()).toContain('graph TD; A-->B\n  B-->C')

    // Native undo reverts inside the block
    editor.commands.undo()
    expect(editor.getMarkdown()).not.toContain('B-->C')

    // Re-insert change and leave block by moving cursor to paragraph below
    editor.commands.insertContentAt(editor.state.selection.from, '\n  B-->D')
    const lastPos = editor.state.doc.content.size - 2
    editor.commands.setTextSelection(lastPos)
    await tick(10)

    expect(block.classList.contains('mermaid-editing')).toBe(false)
    expect(preview.hidden).toBe(false)
    expect(source.hidden).toBe(true)
    expect(preview.querySelector('svg')?.textContent).toContain('B-->D')
  })

  it('Escape exits edit mode to NodeSelection preview without losing edits', async () => {
    const render = vi.fn(async (src: string) => fakeSvg(src))
    const { editor, host } = mountMermaidEditor('```mermaid\ngraph TD; A-->B\n```', render)
    await tick(10)

    const block = host.querySelector('.mermaid-block') as HTMLElement
    const preview = block.querySelector('.mermaid-preview') as HTMLElement
    preview.click()
    expect(block.classList.contains('mermaid-editing')).toBe(true)

    editor.commands.insertContentAt(editor.state.selection.from, '\n  B-->C')
    editor.view.someProp('handleKeyDown', (fn) =>
      fn(editor.view, new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    )
    await tick(10)

    expect(block.classList.contains('mermaid-editing')).toBe(false)
    expect(editor.state.selection instanceof NodeSelection).toBe(true)
    expect(preview.querySelector('svg')?.textContent).toContain('B-->C')
  })

  it('shows code and quiet Diagramm-Syntaxfehler hint on invalid or empty source without losing characters', async () => {
    const render = vi.fn(async (src: string) => {
      if (src.includes('invalid')) throw new Error('Syntax error')
      return fakeSvg(src)
    })

    const invalid = mountMermaidEditor('```mermaid\ninvalid %%%\n```', render)
    await tick(10)
    const invBlock = invalid.host.querySelector('.mermaid-block') as HTMLElement
    expect(invBlock.classList.contains('mermaid-error')).toBe(true)
    expect((invBlock.querySelector('.mermaid-source') as HTMLElement).hidden).toBe(false)
    const invHint = invBlock.querySelector('.mermaid-hint') as HTMLElement
    expect(invHint.hidden).toBe(false)
    expect(invHint.textContent).toBe('Diagramm-Syntaxfehler')
    expect(invalid.editor.getMarkdown().trim()).toBe('```mermaid\ninvalid %%%\n```')

    const empty = mountMermaidEditor('```mermaid\n\n```', render)
    await tick(10)
    const empBlock = empty.host.querySelector('.mermaid-block') as HTMLElement
    expect(empBlock.classList.contains('mermaid-error')).toBe(true)
    expect((empBlock.querySelector('.mermaid-source') as HTMLElement).hidden).toBe(false)
    expect((empBlock.querySelector('.mermaid-hint') as HTMLElement).hidden).toBe(false)
    expect((empBlock.querySelector('.mermaid-hint') as HTMLElement).textContent).toBe('Diagramm-Syntaxfehler')
  })

  it('re-renders mounted diagrams when document data-theme toggles between light and dark', async () => {
    const render = vi.fn(async (src: string, theme: 'light' | 'dark') => fakeSvg(src, theme))
    const { host } = mountMermaidEditor('```mermaid\ngraph TD; A-->B\n```', render)
    await tick(10)
    expect(render).toHaveBeenLastCalledWith('graph TD; A-->B', 'light')

    document.documentElement.dataset.theme = 'dark'
    await tick(15)
    expect(render).toHaveBeenLastCalledWith('graph TD; A-->B', 'dark')
    expect(host.querySelector('.mermaid-preview svg')?.getAttribute('data-theme')).toBe('dark')

    document.documentElement.dataset.theme = 'light'
    await tick(15)
    expect(render).toHaveBeenLastCalledWith('graph TD; A-->B', 'light')
  })

  it('validates real bundled mermaid.parse syntax offline', async () => {
    const { default: mermaid } = await import('mermaid')
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', htmlLabels: false, suppressErrorRendering: true })
    await expect(mermaid.parse('graph TD\n  A --> B')).resolves.toBeTruthy()
    await expect(mermaid.parse('not a valid diagram %%%')).rejects.toThrow()
  }, 30_000)
})

describe('Export with Mermaid SVGs', () => {
  it('emits <figure class="mermaid-diagram"> with sanitized SVG and falls back to <pre><code class="language-mermaid">', () => {
    const md = [
      '```Mermaid',
      'graph TD; A-->B',
      '```',
      '',
      '```mermaid',
      'broken diagram',
      '```'
    ].join('\n')

    const svgs = new Map<string, string>([
      [
        'graph TD; A-->B',
        '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script><rect width="10" height="10"/></svg>'
      ]
    ])

    const html = exportNoteToHtml(makeNote({ body: md }), { mermaidSvgs: svgs })
    expect(html).toContain('<figure class="mermaid-diagram"><svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg></figure>')
    expect(html).toContain('<pre><code class="language-mermaid">broken diagram</code></pre>')
    expect(html).not.toContain('<script')
    expect(html).not.toContain('onload')
    expect(html).toContain("default-src 'none'")
  })

  it('falls back cleanly when mermaidSvgs value has no valid SVG', () => {
    const md = '```mermaid\ngraph TD; A-->B\n```'
    const svgs = new Map<string, string>([['graph TD; A-->B', '<script>alert(1)</script>']])
    const html = exportNoteToHtml(makeNote({ body: md }), { mermaidSvgs: svgs })
    expect(html).not.toContain('<figure class="mermaid-diagram">')
    expect(html).toContain('<pre><code class="language-mermaid">graph TD; A--&gt;B</code></pre>')
  })

  it('forwards mermaidSvgs into folder HTML tree and merged folder PDF HTML', () => {
    const parent = mkdtempSync(join(tmpdir(), 'hushmark-mermaid-folder-'))
    tempDirs.push(parent)
    const snapshot: FolderSnapshot = {
      folderRel: 'Proj',
      folderName: 'Proj',
      notes: [makeNote({ path: 'Proj/N1.md', title: 'Eins', body: '```mermaid\ngraph TD; A-->B\n```' })],
      allNotePaths: ['Proj/N1.md']
    }
    const svgs = new Map<string, string>([['graph TD; A-->B', '<svg viewBox="0 0 10 10"><path d="M0 0"/></svg>']])

    const tree = exportFolderToHtmlTree(snapshot, parent, { mermaidSvgs: svgs })
    const noteHtml = readFileSync(join(tree.exportRootDir, 'N1.html'), 'utf8')
    expect(noteHtml).toContain('<figure class="mermaid-diagram"><svg viewBox="0 0 10 10"><path d="M0 0"/></svg></figure>')
    expect(noteHtml).not.toContain('<script')

    const merged = buildMergedFolderPdfHtml(snapshot, { mermaidSvgs: svgs })
    expect(merged).toContain('<figure class="mermaid-diagram"><svg viewBox="0 0 10 10"><path d="M0 0"/></svg></figure>')
    expect(merged).not.toContain('<script')
  })

  it('renderMermaidSvgs skips BrowserWindow for empty sources and uses locked-down window with network blocking', async () => {
    const emptyMap = await renderMermaidSvgs([])
    expect(emptyMap.size).toBe(0)
    expect(electronMock.windows).toHaveLength(0)

    const blankMap = await renderMermaidSvgs(['   ', '\n'])
    expect(blankMap.size).toBe(0)
    expect(electronMock.windows).toHaveLength(0)

    const scriptDir = mkdtempSync(join(tmpdir(), 'hushmark-mermaid-script-'))
    tempDirs.push(scriptDir)
    const fakeScript = join(scriptDir, 'mermaid.min.js')
    writeFileSync(fakeScript, 'globalThis.mermaid = {};', 'utf8')

    let seenAllowHtml = false
    let seenAllowScript = false
    let seenBlockedHttps = false

    electronMock.execResult = [
      '<svg onload="alert(1)"><script>alert(1)</script><rect/></svg>',
      null
    ]

    electronMock.onLoadFile = (filePath: string) => {
      const cb = electronMock.onBeforeRequestHandler
      if (cb) {
        cb({ url: 'file:///' + filePath.replace(/\\/g, '/') }, (r) => {
          seenAllowHtml = !r.cancel
        })
        cb({ url: 'file:///' + fakeScript.replace(/\\/g, '/') }, (r) => {
          seenAllowScript = !r.cancel
        })
        cb({ url: 'https://evil.example/a.js' }, (r) => {
          seenBlockedHttps = r.cancel === true
        })
      }
    }

    const res = await renderMermaidSvgs(['graph TD; A-->B', 'broken'], { scriptPath: fakeScript })
    expect(electronMock.windows).toHaveLength(1)
    const win = electronMock.windows[0]
    expect(win.opts.show).toBe(false)
    expect(win.opts.webPreferences.sandbox).toBe(true)
    expect(win.opts.webPreferences.contextIsolation).toBe(true)
    expect(win.opts.webPreferences.nodeIntegration).toBe(false)
    expect(win.opts.webPreferences.preload).toBeUndefined()
    expect(seenAllowHtml).toBe(true)
    expect(seenAllowScript).toBe(true)
    expect(seenBlockedHttps).toBe(true)
    expect(win.destroyed).toBe(true)
    expect(electronMock.onBeforeRequestHandler).toBeNull()
    expect(res.get('graph TD; A-->B')).toBe('<svg><rect/></svg>')
    expect(res.has('broken')).toBe(false)
  })

  it('renderMermaidSvgs enforces timeout guard and destroys BrowserWindow in finally', async () => {
    const scriptDir = mkdtempSync(join(tmpdir(), 'hushmark-mermaid-timeout-'))
    tempDirs.push(scriptDir)
    const fakeScript = join(scriptDir, 'mermaid.min.js')
    writeFileSync(fakeScript, 'globalThis.mermaid = {};', 'utf8')
    electronMock.execDelayMs = 200

    await expect(renderMermaidSvgs(['graph TD; A-->B'], { scriptPath: fakeScript, timeoutMs: 30 })).rejects.toThrow()
    expect(electronMock.windows).toHaveLength(1)
    expect(electronMock.windows[0].destroyed).toBe(true)
    expect(electronMock.onBeforeRequestHandler).toBeNull()
  })

  it('resolveMermaidScriptPath locates the bundled mermaid.min.js script', () => {
    const scriptPath = resolveMermaidScriptPath()
    expect(scriptPath.replace(/\\/g, '/')).toMatch(/mermaid\/dist\/mermaid\.min\.js$/)
  })
})
