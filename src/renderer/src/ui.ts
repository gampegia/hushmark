// Kleine UI-Bausteine: Zugriff auf die API, Dialoge, Kontextmenüs, Hinweise.
import type { NotesApi } from '../../shared/api'
import { icon, type IconName } from './icons'

export const api = (window as unknown as { api: NotesApi }).api

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  html?: string
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (html !== undefined) e.innerHTML = html
  return e
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

/** Fehlermeldung aus dem Main-Prozess lesbar machen */
export function errorText(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err)
  return msg.replace(/^Error invoking remote method '[^']+': /, '').replace(/^(Vault)?Error: /, '')
}

// ---------- Hinweise ----------

let toastWrap: HTMLElement | null = null
export function toast(message: string, kind: 'info' | 'error' = 'info', ms = 3500): void {
  if (!toastWrap) {
    toastWrap = el('div', 'toast-wrap')
    document.body.append(toastWrap)
  }
  const t = el('div', `toast ${kind === 'error' ? 'error' : ''}`)
  t.textContent = message
  toastWrap.append(t)
  setTimeout(() => t.remove(), ms)
}

// ---------- Dialoge ----------

interface DialogOptions {
  title: string
  message?: string
  input?: string
  placeholder?: string
  confirm?: string
  danger?: boolean
}

function dialog(opts: DialogOptions): Promise<string | null> {
  return new Promise((resolve) => {
    const overlay = el('div', 'overlay')
    const box = el('div', 'dialog')
    box.append(el('h3', '', escapeHtml(opts.title)))
    if (opts.message) box.append(el('p', '', escapeHtml(opts.message)))
    let input: HTMLInputElement | null = null
    if (opts.input !== undefined) {
      input = el('input')
      input.value = opts.input
      input.placeholder = opts.placeholder ?? ''
      box.append(input)
    }
    const buttons = el('div', 'dialog-buttons')
    const cancel = el('button', 'btn', 'Abbrechen')
    const ok = el('button', opts.danger ? 'btn-danger' : 'btn-primary', escapeHtml(opts.confirm ?? 'OK'))
    buttons.append(cancel, ok)
    box.append(buttons)
    overlay.append(box)
    document.body.append(overlay)

    const done = (v: string | null) => {
      overlay.remove()
      document.removeEventListener('keydown', onKey, true)
      resolve(v)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        done(null)
      } else if (e.key === 'Enter') {
        e.preventDefault()
        e.stopPropagation()
        done(input ? input.value : 'ok')
      }
    }
    document.addEventListener('keydown', onKey, true)
    cancel.onclick = () => done(null)
    ok.onclick = () => done(input ? input.value : 'ok')
    overlay.onmousedown = (e) => {
      if (e.target === overlay) done(null)
    }
    if (input) {
      input.focus()
      input.select()
    } else ok.focus()
  })
}

export async function confirmDialog(title: string, message: string, confirm = 'OK', danger = false): Promise<boolean> {
  return (await dialog({ title, message, confirm, danger })) !== null
}

export function promptDialog(title: string, value = '', placeholder = '', confirm = 'OK'): Promise<string | null> {
  return dialog({ title, input: value, placeholder, confirm })
}

// ---------- Menüs ----------

export type MenuEntry =
  | { label: string; icon?: IconName; hint?: string; danger?: boolean; action: () => void }
  | { separator: true }
  | { heading: string }

let openMenu: HTMLElement | null = null

export function closeMenu(): void {
  openMenu?.remove()
  openMenu = null
}

export function showMenu(x: number, y: number, entries: MenuEntry[]): void {
  closeMenu()
  const m = el('div', 'menu')
  for (const e of entries) {
    if ('separator' in e) m.append(el('div', 'menu-sep'))
    else if ('heading' in e) m.append(el('div', 'menu-label', escapeHtml(e.heading)))
    else {
      const b = el('button', `menu-item ${e.danger ? 'danger' : ''}`)
      b.innerHTML =
        `<span class="menu-ico">${e.icon ? icon(e.icon, 15) : ''}</span>` +
        `<span>${escapeHtml(e.label)}</span>` +
        (e.hint ? `<span class="menu-hint">${escapeHtml(e.hint)}</span>` : '')
      b.onclick = () => {
        closeMenu()
        e.action()
      }
      m.append(b)
    }
  }
  document.body.append(m)
  const r = m.getBoundingClientRect()
  m.style.left = `${Math.min(x, window.innerWidth - r.width - 8)}px`
  m.style.top = `${Math.min(y, window.innerHeight - r.height - 8)}px`
  openMenu = m
}

document.addEventListener('mousedown', (e) => {
  if (openMenu && !openMenu.contains(e.target as Node)) closeMenu()
})
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeMenu()
})
window.addEventListener('blur', closeMenu)
