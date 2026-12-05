// Suche: Ctrl+P = Notiz per Titel öffnen, Ctrl+Shift+F = Volltext, Semantisch = Bedeutungssuche.
import type { SearchHit, SemanticSearchHit, TreeNode } from '../../shared/api'
import {
  compareSearchScores,
  highlightMatchesHtml,
  scoreSearchCandidate,
  tokenizeQuery,
  type SearchScore
} from '../../shared/search-match'
import { highlightSemanticMatchesHtml } from '../../shared/semantic-search'
import type { Explorer } from './explorer'
import { icon } from './icons'
import type { QuickRows } from './note-memory'
import type { Tabs } from './tabs'
import { api, el, escapeHtml } from './ui'

export type SearchMode = 'title' | 'text' | 'semantic'
type AnySearchHit = SearchHit | SemanticSearchHit

const MODE_ORDER: readonly SearchMode[] = ['title', 'text', 'semantic']

function isSemanticHit(h: AnySearchHit): h is SemanticSearchHit {
  return 'score' in h && Array.isArray(h.matchedTerms)
}

/** Alle Notizen des Baums (ohne Ordner), in Baumreihenfolge. */
export function collectNotes(node: TreeNode, out: TreeNode[] = []): TreeNode[] {
  for (const c of node.children ?? []) {
    if (c.type === 'note') out.push(c)
    else collectNotes(c, out)
  }
  return out
}

/** Titelsuche: mehrbegriffig, Akzent-/ß-tolerant und nach Relevanz sortiert. */
export function matchNotes(notes: TreeNode[], query: string, limit = 50): TreeNode[] {
  const parsed = tokenizeQuery(query)
  if (parsed.terms.length === 0) return notes.slice(0, limit)
  const scored: Array<{ note: TreeNode; score: SearchScore }> = []
  for (const n of notes) {
    const folder = n.path.includes('/') ? n.path.slice(0, n.path.lastIndexOf('/')) : ''
    const score = scoreSearchCandidate({ title: n.name, fileStem: n.name, folder }, parsed)
    if (score) scored.push({ note: n, score })
  }
  scored.sort((a, b) => compareSearchScores(a.score, b.score, a.note.name, b.note.name, a.note.path, b.note.path))
  return scored.slice(0, limit).map((s) => s.note)
}

export interface SearchOptions {
  /** rows for the empty title query; omitted = old behaviour */
  quick?: () => QuickRows
}

export function openSearch(explorer: Explorer, tabs: Tabs, mode: SearchMode = 'title', opts: SearchOptions = {}): void {
  if (document.querySelector('.search-box')) return
  const overlay = el('div', 'overlay')
  const box = el('div', 'search-box')
  const head = el('div', 'search-head')
  head.innerHTML = `<span class="ico">${icon('search', 17)}</span>`
  const input = el('input', 'search-input')
  const modes = el('div', 'search-modes')
  const chipTitle = el('button', 'chip', 'Titel')
  const chipText = el('button', 'chip', 'Volltext')
  const chipSemantic = el('button', 'chip', 'Semantisch')
  modes.append(chipTitle, chipText, chipSemantic)
  head.append(input, modes)
  const results = el('div', 'search-results')
  box.append(head, results)
  overlay.append(box)
  document.body.append(overlay)

  let hits: AnySearchHit[] = []
  // Quick list only: section headers (shown before hits[start]) and starred rows
  let sections: { label: string; start: number }[] = []
  let starred = new Set<number>()
  let focus = 0
  let timer: number | undefined
  let seq = 0

  const close = () => {
    seq++
    clearTimeout(timer)
    overlay.remove()
    if (tabs.active && !tabs.active.editor.isDestroyed) tabs.active.editor.view.focus()
  }

  const render = () => {
    results.innerHTML = ''
    const q = input.value.trim()
    if (!hits.length) {
      const emptyText = q
        ? 'Nichts gefunden'
        : mode === 'title'
          ? 'Titel eingeben …'
          : mode === 'text'
            ? 'Suchbegriff eingeben …'
            : 'Frage oder Thema eingeben …'
      results.append(el('div', 'search-empty', emptyText))
      return
    }
    hits.forEach((h, i) => {
      for (const sec of sections) if (sec.start === i) results.append(el('div', 'search-section', sec.label))
      const row = el('div', `search-hit ${i === focus ? 'focus' : ''}`)
      row.dataset.path = h.path
      const folder = h.path.includes('/') ? h.path.slice(0, h.path.lastIndexOf('/')) : ''
      const titleText = h.title || 'Unbenannt'
      if (mode === 'semantic' && isSemanticHit(h)) {
        const titleHtml = highlightSemanticMatchesHtml(titleText, h.matchedTerms, escapeHtml)
        const folderHtml = highlightSemanticMatchesHtml(folder, h.matchedTerms, escapeHtml)
        const scoreVal = Math.max(0, Math.min(100, Math.round(h.score)))
        const headingHtml = h.heading ? highlightSemanticMatchesHtml(h.heading, h.matchedTerms, escapeHtml) : ''
        const snippetHtml = h.snippet ? highlightSemanticMatchesHtml(h.snippet, h.matchedTerms, escapeHtml) : ''
        row.innerHTML =
          `<div class="hit-head"><span class="hit-title">${titleHtml}</span>` +
          `<span class="hit-path">${folderHtml}</span>` +
          `<span class="hit-score">${scoreVal}%</span></div>` +
          (headingHtml ? `<div class="hit-heading">${headingHtml}</div>` : '') +
          (snippetHtml ? `<div class="hit-snippet semantic">${snippetHtml}</div>` : '')
      } else {
        const titleHtml = q ? highlightMatchesHtml(titleText, q, escapeHtml) : escapeHtml(titleText)
        const folderHtml = q ? highlightMatchesHtml(folder, q, escapeHtml) : escapeHtml(folder)
        const snippetHtml = h.snippet ? (q ? highlightMatchesHtml(h.snippet, q, escapeHtml) : escapeHtml(h.snippet)) : ''
        row.innerHTML =
          `<div><span class="hit-title">${titleHtml}</span>${starred.has(i) ? `<span class="hit-star">${icon('star', 12)}</span>` : ''}` +
          `<span class="hit-path">${folderHtml}</span></div>` +
          (snippetHtml ? `<div class="hit-snippet">${snippetHtml}</div>` : '')
      }
      row.onclick = () => pick(i)
      results.append(row)
    })
    results.querySelector('.focus')?.scrollIntoView({ block: 'nearest' })
  }

  const pick = (i: number) => {
    const h = hits[i]
    if (!h) return
    seq++
    clearTimeout(timer)
    overlay.remove()
    void tabs.open(h.path)
  }

  const run = () => {
    clearTimeout(timer)
    const my = ++seq
    const q = input.value.trim()
    focus = 0
    sections = []
    starred = new Set()
    if (mode === 'title') {
      hits = matchNotes(explorer.allNotes(), q).map((n) => ({ path: n.path, title: n.name, snippet: '' }))
      if (!q) {
        hits = []
        const rows = opts.quick?.()
        if (rows) {
          const add = (label: string, list: QuickRows['recent']) => {
            if (!list.length) return
            sections.push({ label, start: hits.length })
            for (const n of list) {
              if (n.star) starred.add(hits.length)
              hits.push({ path: n.path, title: n.path.slice(n.path.lastIndexOf('/') + 1).replace(/\.md$/i, ''), snippet: '' })
            }
          }
          add('Zuletzt geöffnet', rows.recent)
          add('Favoriten', rows.favorites)
        }
      }
      render()
    } else {
      if (!q) {
        hits = []
        render()
        return
      }
      const targetMode = mode
      timer = window.setTimeout(async () => {
        const r = targetMode === 'semantic' ? await api.semanticSearch(q) : await api.search(q)
        if (my !== seq) return
        hits = r
        render()
      }, 150)
    }
  }

  const setMode = (m: SearchMode) => {
    mode = m
    chipTitle.classList.toggle('on', m === 'title')
    chipText.classList.toggle('on', m === 'text')
    chipSemantic.classList.toggle('on', m === 'semantic')
    input.placeholder =
      m === 'title' ? 'Notiz öffnen …' : m === 'text' ? 'In allen Notizen suchen …' : 'Frage oder Thema eingeben …'
    input.focus()
    run()
  }

  chipTitle.onclick = () => setMode('title')
  chipText.onclick = () => setMode('text')
  chipSemantic.onclick = () => setMode('semantic')
  input.addEventListener('input', run)
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close()
    else if (e.key === 'ArrowDown') {
      e.preventDefault()
      focus = Math.min(focus + 1, hits.length - 1)
      render()
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      focus = Math.max(focus - 1, 0)
      render()
    } else if (e.key === 'Enter') {
      e.preventDefault()
      pick(focus)
    } else if (e.key === 'Tab') {
      e.preventDefault()
      const step = e.shiftKey ? -1 : 1
      const next = MODE_ORDER[(MODE_ORDER.indexOf(mode) + step + MODE_ORDER.length) % MODE_ORDER.length]
      setMode(next)
    }
  })
  overlay.addEventListener('mousedown', (e) => {
    if (e.target === overlay) close()
  })
  setMode(mode)
}
