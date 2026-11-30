// Sidebar block "Favoriten": a short list of starred notes above the tree.
import type { NoteRef } from '../../shared/api'
import { icon } from './icons'
import { el, escapeHtml, showMenu } from './ui'

export interface FavoritesPanelDeps {
  open(path: string): void
  remove(ref: NoteRef): void
}

export class FavoritesPanel {
  private list: HTMLElement

  constructor(
    private root: HTMLElement,
    private deps: FavoritesPanelDeps
  ) {
    this.list = root.querySelector<HTMLElement>('.fav-list') ?? root.appendChild(el('div', 'fav-list'))
  }

  /** root.hidden = favs.length === 0; rows in the given order */
  render(favs: readonly NoteRef[], activePath: string | null): void {
    this.root.hidden = favs.length === 0
    this.list.innerHTML = ''
    for (const ref of favs) {
      const name = (ref.path.split('/').pop() ?? ref.path).replace(/\.md$/i, '')
      const row = el('div', 'fav-row')
      if (ref.path === activePath) row.classList.add('active')
      row.title = ref.path
      row.dataset.path = ref.path
      row.innerHTML = `<span class="ico">${icon('star', 15)}</span><span class="label">${escapeHtml(name)}</span>`
      row.addEventListener('click', () => this.deps.open(ref.path))
      row.addEventListener('contextmenu', (e) => {
        e.preventDefault()
        showMenu(e.clientX, e.clientY, [
          { label: 'Öffnen', icon: 'file', action: () => this.deps.open(ref.path) },
          { label: 'Aus Favoriten entfernen', action: () => this.deps.remove(ref) }
        ])
      })
      this.list.append(row)
    }
  }
}
