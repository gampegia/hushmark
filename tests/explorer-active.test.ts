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
