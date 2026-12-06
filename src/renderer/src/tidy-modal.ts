// Progress and preview/diff modal for local AI tidy-up of dump lists.
import { el, escapeHtml } from './ui'

export type DiffKind = 'same' | 'del' | 'add'

export interface DiffLine {
  kind: DiffKind
  text: string
}

export interface TidyProgressHandle {
  close(): void
}

export interface TidyPreviewOptions {
  title: string
  beforeOpen: string
  afterOpen: string
}

const MAX_LCS_CELLS = 160_000

function splitLines(text: string): string[] {
  if (text === '') return []
  return text.replace(/\r\n/g, '\n').split('\n')
}

/** Computes a deterministic line-level diff (`same`, `del`, `add`) between before and after text. */
export function computeLineDiff(before: string, after: string): DiffLine[] {
  const a = splitLines(before)
  const b = splitLines(after)

  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++

  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }

  const out: DiffLine[] = []
  for (let i = 0; i < start; i++) out.push({ kind: 'same', text: a[i] })

  const midA = a.slice(start, endA)
  const midB = b.slice(start, endB)
  const m = midA.length
  const n = midB.length

  if (m === 0 && n === 0) {
    // Only shared prefix/suffix
  } else if (m === 0) {
    for (const line of midB) out.push({ kind: 'add', text: line })
  } else if (n === 0) {
    for (const line of midA) out.push({ kind: 'del', text: line })
  } else if (m * n > MAX_LCS_CELLS) {
    for (const line of midA) out.push({ kind: 'del', text: line })
    for (const line of midB) out.push({ kind: 'add', text: line })
  } else {
    const cols = n + 1
    const dp = new Uint32Array((m + 1) * cols)
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (midA[i] === midB[j]) {
          dp[i * cols + j] = 1 + dp[(i + 1) * cols + (j + 1)]
        } else {
          const down = dp[(i + 1) * cols + j]
          const right = dp[i * cols + (j + 1)]
          dp[i * cols + j] = down >= right ? down : right
        }
      }
    }
    let i = 0
    let j = 0
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        out.push({ kind: 'same', text: midA[i] })
        i++
        j++
      } else if (dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) {
        out.push({ kind: 'del', text: midA[i] })
        i++
      } else {
        out.push({ kind: 'add', text: midB[j] })
        j++
      }
    }
    while (i < m) out.push({ kind: 'del', text: midA[i++] })
    while (j < n) out.push({ kind: 'add', text: midB[j++] })
  }

  for (let i = endA; i < a.length; i++) out.push({ kind: 'same', text: a[i] })
  return out
}

/** Shows a calm progress dialog while local Claude CLI runs; Esc or Abbrechen triggers `onCancel`. */
export function showTidyProgress(title: string, onCancel: () => void): TidyProgressHandle {
  const prevFocus = document.activeElement
  const overlay = el('div', 'overlay')
  const box = el('div', 'dialog tidy-progress')
  box.setAttribute('role', 'dialog')
  box.setAttribute('aria-modal', 'true')
  box.setAttribute('aria-busy', 'true')

  const heading = el('h3', '', 'Dump-Liste wird aufgeräumt …')
  heading.id = 'tidy-progress-title'
  box.setAttribute('aria-labelledby', heading.id)

  const statusText = title.trim()
    ? `„${title.trim()}“ wird geordnet …`
    : 'Offene Einträge werden geordnet …'
  const body = el(
    'div',
    'tidy-progress-body',
    `<span class="tidy-spinner" aria-hidden="true"></span><span>${escapeHtml(statusText)}</span>`
  )

  const buttons = el('div', 'dialog-buttons')
  const cancelBtn = el('button', 'btn tidy-cancel', 'Abbrechen')
  cancelBtn.type = 'button'
  buttons.append(cancelBtn)

  box.append(heading, body, buttons)
  overlay.append(box)
  document.body.append(overlay)

  let closed = false
  const close = (): void => {
    if (closed) return
    closed = true
    overlay.remove()
    document.removeEventListener('keydown', onKey, true)
    if (prevFocus instanceof HTMLElement && prevFocus.isConnected) prevFocus.focus()
  }

  const cancel = (): void => {
    if (closed) return
    close()
    onCancel()
  }

  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      cancel()
    } else if (e.key === 'Tab') {
      e.preventDefault()
      e.stopPropagation()
      cancelBtn.focus()
    }
  }

  document.addEventListener('keydown', onKey, true)
  cancelBtn.onclick = cancel
  overlay.onmousedown = (e) => {
    if (e.target === overlay) {
      e.preventDefault()
      cancelBtn.focus()
    }
  }
  cancelBtn.focus()

  return { close }
}

/** Opens the before/after diff preview modal; resolves `true` on Übernehmen, `false` on Abbrechen/Esc. */
export function openTidyPreviewModal(opts: TidyPreviewOptions): Promise<boolean> {
  return new Promise((resolve) => {
    const prevFocus = document.activeElement
    const overlay = el('div', 'overlay')
    const box = el('div', 'dialog tidy-modal')
    box.setAttribute('role', 'dialog')
    box.setAttribute('aria-modal', 'true')

    const headingText = opts.title.trim()
      ? `Vorschau: „${opts.title.trim()}“`
      : 'Vorschau: Dump-Liste aufräumen'
    const heading = el('h3', '', escapeHtml(headingText))
    heading.id = 'tidy-modal-title'
    box.setAttribute('aria-labelledby', heading.id)

    const note = el('p', 'tidy-note', 'Frontmatter und „Erledigt“ bleiben unverändert.')

    const diffEl = el('div', 'tidy-diff')
    diffEl.setAttribute('role', 'region')
    diffEl.setAttribute('aria-label', 'Änderungsvorschau')
    diffEl.tabIndex = 0

    for (const line of computeLineDiff(opts.beforeOpen, opts.afterOpen)) {
      const sign = line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '
      const row = el('div', `tidy-diff-line tidy-diff-${line.kind}`)
      const signEl = el('span', 'tidy-diff-sign')
      signEl.setAttribute('aria-hidden', 'true')
      signEl.textContent = sign
      const textEl = el('span', 'tidy-diff-text')
      textEl.textContent = line.text
      row.append(signEl, textEl)
      diffEl.append(row)
    }

    const buttons = el('div', 'dialog-buttons')
    const cancelBtn = el('button', 'btn tidy-cancel', 'Abbrechen')
    cancelBtn.type = 'button'
    const applyBtn = el('button', 'btn-primary tidy-apply', 'Übernehmen')
    applyBtn.type = 'button'
    buttons.append(cancelBtn, applyBtn)

    box.append(heading, note, diffEl, buttons)
    overlay.append(box)
    document.body.append(overlay)

    let doneCalled = false
    const done = (accepted: boolean): void => {
      if (doneCalled) return
      doneCalled = true
      overlay.remove()
      document.removeEventListener('keydown', onKey, true)
      if (prevFocus instanceof HTMLElement && prevFocus.isConnected) prevFocus.focus()
      resolve(accepted)
    }

    const focusables = (): HTMLElement[] =>
      [diffEl, cancelBtn, applyBtn].filter((node) => node.isConnected && !(node as HTMLButtonElement).disabled)

    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        done(false)
      } else if (e.key === 'Tab') {
        e.preventDefault()
        e.stopPropagation()
        const list = focusables()
        if (!list.length) return
        const idx = list.indexOf(document.activeElement as HTMLElement)
        const next = e.shiftKey
          ? idx <= 0
            ? list[list.length - 1]
            : list[idx - 1]
          : idx < 0 || idx === list.length - 1
            ? list[0]
            : list[idx + 1]
        next.focus()
      } else if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault()
        e.stopPropagation()
        done(document.activeElement !== cancelBtn)
      }
    }

    document.addEventListener('keydown', onKey, true)
    cancelBtn.onclick = () => done(false)
    applyBtn.onclick = () => done(true)
    overlay.onmousedown = (e) => {
      if (e.target === overlay) done(false)
    }
    applyBtn.focus()
  })
}
