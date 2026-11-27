// @vitest-environment happy-dom
// Explorer: folder menu entry "Dump-Liste hier anlegen" creates or opens the folder's dump list.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TreeNode } from '../src/shared/api'

const tree: TreeNode = {
  type: 'folder',
  name: 'Notizen',
  path: '',
  children: [{ type: 'folder', name: 'Projekt Ä', path: 'Projekt Ä', children: [] }]
}
const fakeApi = {
  listTree: vi.fn(async () => tree),
  createDumpList: vi.fn(async (folder: string) => ({ path: `${folder}/Dump.md`, created: true }))
}
;(window as any).api = fakeApi
const { Explorer } = await import('../src/renderer/src/explorer')

const fakeTabs = { open: vi.fn(async () => null), activePath: null }
let explorer: InstanceType<typeof Explorer>
type Entry = { label?: string; icon?: string; action?: () => void }
const menu = (node: TreeNode): Entry[] => (explorer as any).folderMenu(node)
const label = 'Dump-Liste hier anlegen'

beforeEach(() => {
  vi.clearAllMocks()
  document.body.innerHTML = ''
  explorer = new Explorer(document.body.appendChild(document.createElement('div')), fakeTabs as any)
})

describe('folder menu', () => {
  it('offers the entry right after "Neuer Unterordner" on a non-root folder', () => {
    const labels = menu(tree.children![0]).map((e) => e.label)
    expect(labels.indexOf(label)).toBe(labels.indexOf('Neuer Unterordner') + 1)
    expect(menu(tree.children![0]).find((e) => e.label === label)?.icon).toBe('listChecks')
  })

  it('has no entry on the root folder', () => {
    expect(menu(tree).map((e) => e.label)).not.toContain(label)
  })
})

describe('createDumpList', () => {
  it('creates via the api, expands the folder, refreshes and opens the list', async () => {
    await explorer.createDumpList('Projekt Ä')
    expect(fakeApi.createDumpList).toHaveBeenCalledWith('Projekt Ä')
    expect(explorer.expanded.has('Projekt Ä')).toBe(true)
    expect(fakeApi.listTree).toHaveBeenCalled()
    expect(fakeTabs.open).toHaveBeenCalledWith('Projekt Ä/Dump.md')
  })

  it('opens an existing list the api returns', async () => {
    fakeApi.createDumpList.mockResolvedValueOnce({ path: 'Projekt Ä/Ideen.md', created: false })
    await explorer.createDumpList('Projekt Ä')
    expect(fakeTabs.open).toHaveBeenCalledWith('Projekt Ä/Ideen.md')
  })

  it('shows an error toast and opens nothing when the api fails', async () => {
    fakeApi.createDumpList.mockRejectedValueOnce(new Error('Zugriff verweigert'))
    await explorer.createDumpList('Projekt Ä')
    expect(fakeTabs.open).not.toHaveBeenCalled()
    expect(document.querySelector('.toast.error')?.textContent).toBe(
      'Dump-Liste konnte nicht angelegt werden: Zugriff verweigert'
    )
  })
})
