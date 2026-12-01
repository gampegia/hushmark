// @vitest-environment happy-dom
// Explorer: public wrappers for the active note (command palette "Notiz umbenennen" / "Notiz löschen").
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TreeNode } from '../src/shared/api'

const tree: TreeNode = {
  type: 'folder',
  name: 'Notizen',
  path: '',
  children: [
    { type: 'folder', name: 'P', path: 'P', children: [{ type: 'note', name: 'A', path: 'P/A.md' }] }
  ]
}
const fakeApi = {
  listTree: vi.fn(async () => tree),
  readNote: vi.fn(async (path: string) => ({ path, id: 'x', title: 'A', created: '', updated: '', body: '' })),
  trash: vi.fn(async () => {}),
  setTitle: vi.fn(async () => ({}))
}
;(window as any).api = fakeApi
Element.prototype.scrollIntoView ??= () => {}
const { Explorer } = await import('../src/renderer/src/explorer')

const fakeTabs = {
  find: () => undefined,
  open: vi.fn(),
  runExclusive: (fn: () => Promise<void>) => fn(),
  closeUnder: vi.fn(),
  relink: vi.fn()
}
let explorer: InstanceType<typeof Explorer>

beforeEach(() => {
  vi.clearAllMocks()
  document.body.innerHTML = ''
  explorer = new Explorer(document.body.appendChild(document.createElement('div')), fakeTabs as any)
})

describe('active note wrappers', () => {
  it('activeNote follows setActive and ignores templates', async () => {
    await explorer.refresh()
    explorer.setActive('P/A.md')
    expect(explorer.activeNote?.path).toBe('P/A.md')
    explorer.setActive('.templates/Meeting.md')
    expect(explorer.activeNote).toBeNull()
    explorer.setActive(null)
    expect(explorer.activeNote).toBeNull()
  })

  it('activeNote is null for a folder path', async () => {
    await explorer.refresh()
    explorer.setActive('P')
    expect(explorer.activeNote).toBeNull()
  })

  it('deleteActiveNote asks first; cancel trashes nothing', async () => {
    await explorer.refresh()
    explorer.setActive('P/A.md')
    const p = explorer.deleteActiveNote()
    await vi.waitFor(() => expect(document.querySelector('.dialog h3')).not.toBeNull())
    expect(document.querySelector('.dialog h3')!.textContent).toBe('Notiz löschen?')
    document.querySelector<HTMLButtonElement>('.dialog .btn')!.click()
    await p
    expect(fakeApi.trash).not.toHaveBeenCalled()
  })

  it('renameActiveNote prompts with the current title', async () => {
    await explorer.refresh()
    explorer.setActive('P/A.md')
    const p = explorer.renameActiveNote()
    await vi.waitFor(() => expect(document.querySelector('.dialog input')).not.toBeNull())
    expect(fakeApi.readNote).toHaveBeenCalledWith('P/A.md')
    expect(document.querySelector<HTMLInputElement>('.dialog input')!.value).toBe('A')
    document.querySelector<HTMLButtonElement>('.dialog .btn')!.click()
    await p
    expect(fakeApi.setTitle).not.toHaveBeenCalled()
    expect(fakeTabs.relink).not.toHaveBeenCalled()
  })

  it('wrappers do nothing without an active note', async () => {
    await explorer.refresh()
    explorer.setActive(null)
    await explorer.renameActiveNote()
    await explorer.deleteActiveNote()
    expect(document.querySelector('.dialog')).toBeNull()
    expect(fakeApi.readNote).not.toHaveBeenCalled()
  })
})

describe('favorite entry', () => {
  const rightClick = (name: string) => {
    const row = [...document.querySelectorAll('.tree-row')].find((r) => r.querySelector('.label')?.textContent === name)!
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
  }
  const labels = () => [...document.querySelectorAll('.menu-item')].map((b) => b.textContent)

  it('note menu shows the favorite entry after Öffnen and runs it', async () => {
    const action = vi.fn()
    explorer.favoriteEntry = vi.fn(async () => ({ label: 'Zu Favoriten', action }))
    await explorer.refresh()
    explorer.setActive('P/A.md')
    rightClick('A')
    await vi.waitFor(() => expect(document.querySelector('.menu')).not.toBeNull())
    expect(labels().slice(0, 2)).toEqual(['Öffnen', 'Zu Favoriten'])
    ;[...document.querySelectorAll<HTMLElement>('.menu-item')][1].click()
    expect(action).toHaveBeenCalled()
  })

  it('no id leaves the entry out', async () => {
    explorer.favoriteEntry = async () => null
    await explorer.refresh()
    explorer.setActive('P/A.md')
    rightClick('A')
    await vi.waitFor(() => expect(document.querySelector('.menu')).not.toBeNull())
    expect(labels().slice(0, 2)).toEqual(['Öffnen', 'Umbenennen'])
  })

  it('a failing lookup still shows the menu', async () => {
    explorer.favoriteEntry = async () => {
      throw new Error('boom')
    }
    await explorer.refresh()
    explorer.setActive('P/A.md')
    rightClick('A')
    await vi.waitFor(() => expect(document.querySelector('.menu')).not.toBeNull())
    expect(labels().slice(0, 2)).toEqual(['Öffnen', 'Umbenennen'])
  })

  it('note menu shows PDF and HTML export entries and calls onExport', async () => {
    const onExport = vi.fn()
    explorer.onExport = onExport
    explorer.favoriteEntry = async () => null
    explorer.expanded.add('P')
    await explorer.refresh()

    rightClick('A')
    await vi.waitFor(() => expect(document.querySelector('.menu')).not.toBeNull())
    expect(labels()).toContain('Als PDF exportieren …')
    expect(labels()).toContain('Als HTML exportieren …')

    const items = [...document.querySelectorAll<HTMLElement>('.menu-item')]
    items.find((b) => b.textContent === 'Als PDF exportieren …')!.click()
    expect(onExport).toHaveBeenLastCalledWith('P/A.md', 'pdf')

    rightClick('A')
    await vi.waitFor(() => expect(document.querySelector('.menu')).not.toBeNull())
    ;[...document.querySelectorAll<HTMLElement>('.menu-item')]
      .find((b) => b.textContent === 'Als HTML exportieren …')!
      .click()
    expect(onExport).toHaveBeenLastCalledWith('P/A.md', 'html')
  })

  it('folder menu (non-root and root) shows PDF and HTML export entries and calls onExportFolder', async () => {
    const onExportFolder = vi.fn()
    explorer.onExportFolder = onExportFolder
    await explorer.refresh()

    // Non-root folder
    rightClick('P')
    await vi.waitFor(() => expect(document.querySelector('.menu')).not.toBeNull())
    expect(labels()).toContain('Als PDF exportieren …')
    expect(labels()).toContain('Als HTML exportieren …')
    expect(labels().indexOf('Als PDF exportieren …')).toBeGreaterThan(labels().indexOf('Im Explorer zeigen'))
    expect(labels().indexOf('Als HTML exportieren …')).toBeLessThan(labels().indexOf('Löschen'))
    ;[...document.querySelectorAll<HTMLElement>('.menu-item')]
      .find((b) => b.textContent === 'Als PDF exportieren …')!
      .click()
    expect(onExportFolder).toHaveBeenLastCalledWith('P', 'pdf')

    // Root empty-area menu
    const treeRoot = document.body.firstElementChild!
    treeRoot.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    await vi.waitFor(() => expect(document.querySelector('.menu')).not.toBeNull())
    expect(labels()).toContain('Als PDF exportieren …')
    expect(labels()).toContain('Als HTML exportieren …')
    ;[...document.querySelectorAll<HTMLElement>('.menu-item')]
      .find((b) => b.textContent === 'Als HTML exportieren …')!
      .click()
    expect(onExportFolder).toHaveBeenLastCalledWith('', 'html')
  })
})
