// @vitest-environment happy-dom
// Tidy modal: progress dialog, line diff, preview/diff modal, and Explorer dump-list context menu.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TreeNode } from '../src/shared/api'

// KaTeX refuses quirks mode on import via explorer -> note-editor.
vi.hoisted(() => Object.defineProperty(document, 'compatMode', { value: 'CSS1Compat', configurable: true }))

const fakeApi = {
  listTree: vi.fn(async (): Promise<TreeNode> => ({
    type: 'folder',
    name: 'Notizen',
    path: '',
    children: [
      { type: 'note', name: 'Dump', path: 'Dump.md' },
      { type: 'note', name: 'Normal', path: 'Normal.md' }
    ]
  })),
  isDumpList: vi.fn(async (p: string) => p === 'Dump.md')
}
;(window as any).api = fakeApi

const { computeLineDiff, openTidyPreviewModal, showTidyProgress } = await import('../src/renderer/src/tidy-modal')
const { Explorer } = await import('../src/renderer/src/explorer')

beforeEach(() => {
  vi.clearAllMocks()
  document.body.innerHTML = ''
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('computeLineDiff', () => {
  it('marks identical lines as same and captures additions, deletions, and reordering', () => {
    expect(computeLineDiff('- [ ] a\n- [ ] b', '- [ ] a\n- [ ] b')).toEqual([
      { kind: 'same', text: '- [ ] a' },
      { kind: 'same', text: '- [ ] b' }
    ])

    expect(computeLineDiff('', '')).toEqual([])

    const diff = computeLineDiff('- [ ] b\n- [ ] a\n- [ ] alt', '## Fokus\n- [ ] a\n- [ ] b')
    expect(diff.some((d) => d.kind === 'add' && d.text === '## Fokus')).toBe(true)
    expect(diff.some((d) => d.kind === 'del' && d.text === '- [ ] alt')).toBe(true)
    expect(diff.some((d) => d.kind === 'same' && d.text === '- [ ] a')).toBe(true)
  })

  it('falls back cleanly when changed region exceeds MAX_LCS_CELLS', () => {
    const before = Array.from({ length: 410 }, (_, i) => `- [ ] alt ${i}`).join('\n')
    const after = Array.from({ length: 410 }, (_, i) => `- [ ] neu ${i}`).join('\n')
    const diff = computeLineDiff(before, after)
    expect(diff).toHaveLength(820)
    expect(diff.slice(0, 410).every((d) => d.kind === 'del')).toBe(true)
    expect(diff.slice(410).every((d) => d.kind === 'add')).toBe(true)
  })
})

describe('showTidyProgress', () => {
  it('shows calm progress dialog, invokes onCancel on Esc or Abbrechen, and restores focus', () => {
    const trigger = document.body.appendChild(document.createElement('button'))
    trigger.focus()

    const onCancel = vi.fn()
    const handle = showTidyProgress('Projekt Dump', onCancel)
    expect(document.querySelector('.overlay .dialog.tidy-progress')?.getAttribute('aria-busy')).toBe('true')
    expect(document.querySelector('.tidy-progress-body')?.textContent).toContain('Projekt Dump')

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(document.querySelector('.overlay')).toBeNull()
    expect(document.activeElement).toBe(trigger)

    // Idempotent close without firing onCancel
    const onCancel2 = vi.fn()
    const handle2 = showTidyProgress('', onCancel2)
    handle2.close()
    handle2.close()
    expect(onCancel2).not.toHaveBeenCalled()
    expect(document.querySelector('.overlay')).toBeNull()

    // Click Abbrechen
    const onCancel3 = vi.fn()
    showTidyProgress('Liste', onCancel3)
    const cancelBtn = document.querySelector<HTMLButtonElement>('.tidy-progress .tidy-cancel')!
    const other = document.body.appendChild(document.createElement('button'))
    other.focus()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(cancelBtn)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(cancelBtn)
    other.focus()
    document.querySelector('.overlay')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(document.activeElement).toBe(cancelBtn)

    cancelBtn.click()
    expect(onCancel3).toHaveBeenCalledTimes(1)
    expect(document.querySelector('.overlay')).toBeNull()
    handle.close()
  })
})

describe('openTidyPreviewModal', () => {
  it('renders safety note, escaped diff lines, and resolves true on Übernehmen', async () => {
    const p = openTidyPreviewModal({
      title: 'Dump',
      beforeOpen: '- [ ] b <script>\n- [ ] a',
      afterOpen: '## Themen\n- [ ] a\n- [ ] b <script>'
    })

    const modal = document.querySelector('.overlay .dialog.tidy-modal')!
    expect(modal).not.toBeNull()
    expect(modal.querySelector('.tidy-note')?.textContent).toBe('Frontmatter und „Erledigt“ bleiben unverändert.')
    expect(modal.querySelector('script')).toBeNull()
    expect(modal.querySelectorAll('.tidy-diff-add').length).toBeGreaterThan(0)
    expect(modal.querySelectorAll('.tidy-diff-del').length).toBeGreaterThan(0)

    document.querySelector<HTMLButtonElement>('.tidy-apply')!.click()
    expect(await p).toBe(true)
    expect(document.querySelector('.overlay')).toBeNull()
  })

  it('resolves false on Abbrechen, Escape, backdrop mousedown, and Enter on cancel button', async () => {
    const trigger = document.body.appendChild(document.createElement('button'))
    trigger.focus()

    // Escape
    const p1 = openTidyPreviewModal({ title: 'Dump', beforeOpen: 'a', afterOpen: 'b' })
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(await p1).toBe(false)
    expect(document.activeElement).toBe(trigger)

    // Backdrop click
    const p2 = openTidyPreviewModal({ title: 'Dump', beforeOpen: 'a', afterOpen: 'b' })
    document.querySelector('.overlay')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(await p2).toBe(false)

    // Enter while cancel button focused -> false
    const p3 = openTidyPreviewModal({ title: 'Dump', beforeOpen: 'a', afterOpen: 'b' })
    const cancelBtn = document.querySelector<HTMLButtonElement>('.tidy-cancel')!
    cancelBtn.focus()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    expect(await p3).toBe(false)

    // Enter while apply button focused -> true
    const p4 = openTidyPreviewModal({ title: 'Dump', beforeOpen: 'a', afterOpen: 'b' })
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    expect(await p4).toBe(true)
  })

  it('traps Tab and Shift+Tab focus within preview modal controls', async () => {
    const p = openTidyPreviewModal({ title: 'Dump', beforeOpen: '- [ ] a', afterOpen: '- [ ] b' })
    const diffEl = document.querySelector<HTMLElement>('.tidy-diff')!
    const cancelBtn = document.querySelector<HTMLButtonElement>('.tidy-cancel')!
    const applyBtn = document.querySelector<HTMLButtonElement>('.tidy-apply')!

    expect(document.activeElement).toBe(applyBtn)

    const tab = (shiftKey = false) =>
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true }))

    tab(false)
    expect(document.activeElement).toBe(diffEl)
    tab(false)
    expect(document.activeElement).toBe(cancelBtn)
    tab(false)
    expect(document.activeElement).toBe(applyBtn)

    tab(true)
    expect(document.activeElement).toBe(cancelBtn)
    tab(true)
    expect(document.activeElement).toBe(diffEl)
    tab(true)
    expect(document.activeElement).toBe(applyBtn)

    applyBtn.click()
    expect(await p).toBe(true)
  })

  it('constrains tidy-modal max-width to 640px in styles.css', () => {
    const css = readFileSync(join(__dirname, '..', 'src/renderer/src/styles.css'), 'utf8')
    expect(css).toMatch(/\.dialog\.tidy-modal\s*\{[^}]*max-width:\s*min\(640px/)
  })
})

describe('Explorer dump-list context menu', () => {
  it('shows Dump-Liste aufräumen only on dump lists and handles lookup errors safely', async () => {
    const fakeTabs = {
      find: vi.fn((p: string) => (p === 'OpenDump.md' ? { path: 'OpenDump.md', dump: 'project' } : undefined)),
      open: vi.fn()
    }
    const explorer = new Explorer(document.body.appendChild(document.createElement('div')), fakeTabs as any)
    const onTidy = vi.fn()
    explorer.onTidyDumpList = onTidy
    explorer.favoriteEntry = async () => null

    await explorer.refresh()

    const rightClick = (name: string) => {
      const row = [...document.querySelectorAll('.tree-row')].find((r) => r.querySelector('.label')?.textContent === name)!
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    }
    const menuLabels = () => [...document.querySelectorAll('.menu-item')].map((b) => b.textContent)

    // Closed dump list -> api.isDumpList returns true -> menu includes tidy entry
    rightClick('Dump')
    await vi.waitFor(() => expect(document.querySelector('.menu')).not.toBeNull())
    expect(menuLabels()).toContain('Dump-Liste aufräumen …')
    ;[...document.querySelectorAll<HTMLElement>('.menu-item')]
      .find((b) => b.textContent === 'Dump-Liste aufräumen …')!
      .click()
    expect(onTidy).toHaveBeenCalledWith('Dump.md')

    // Ordinary note -> omitted
    rightClick('Normal')
    await vi.waitFor(() => expect(document.querySelector('.menu')).not.toBeNull())
    expect(menuLabels()).not.toContain('Dump-Liste aufräumen …')

    // Open dump list tab -> resolved from tab.dump without IPC
    const openMenu = await (explorer as any).noteMenu({ type: 'note', name: 'OpenDump', path: 'OpenDump.md' })
    expect(openMenu.some((e: { label?: string }) => e.label === 'Dump-Liste aufräumen …')).toBe(true)

    // Failing lookup still renders the rest of the menu
    fakeApi.isDumpList.mockRejectedValueOnce(new Error('io'))
    rightClick('Dump')
    await vi.waitFor(() => expect(document.querySelector('.menu')).not.toBeNull())
    expect(menuLabels()).toContain('Öffnen')
    expect(menuLabels()).not.toContain('Dump-Liste aufräumen …')
  })
})
