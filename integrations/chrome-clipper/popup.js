// Hushmark Web Clipper popup UI: quick-capture chooser ergonomics + background handoff.

/** Maps keyboard events to chooser/form actions, matching Hushmark Quick Capture. */
export function keyAction(e) {
  if (e.isComposing) return null
  switch (e.key) {
    case 'Enter':
      return 'submit'
    case 'Escape':
      return 'cancel'
    case 'Tab':
      return e.shiftKey ? 'prev' : 'next'
    case 'ArrowDown':
      return 'next'
    case 'ArrowUp':
      return 'prev'
    default:
      return null
  }
}

export function isHttpUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim())
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

function sendRuntimeMessage(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      const err = chrome.runtime.lastError
      if (err) reject(new Error(err.message))
      else resolve(response)
    })
  })
}

async function readTabContent(tabId) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => ({
        selection: (window.getSelection()?.toString() || '').trim(),
        pageText: (document.body?.innerText || '').trim().slice(0, 40000)
      })
    })
    return results?.[0]?.result || { selection: '', pageText: '' }
  } catch {
    return { selection: '', pageText: '' }
  }
}

export function createChromeBridge() {
  return {
    async getState() {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true })
      const tab = tabs?.[0] || { id: undefined, title: '', url: '' }
      const url = tab.url || ''
      const title = tab.title || ''
      const [bgState, content] = await Promise.all([
        sendRuntimeMessage({ type: 'clipper:getState' }).catch(() => ({
          lists: [{ key: '', label: 'Allgemein' }],
          prefs: { lastList: '', summarize: false },
          queueCount: 0,
          hostError: 'Verbindung zum Hintergrunddienst fehlgeschlagen.'
        })),
        tab.id && isHttpUrl(url) ? readTabContent(tab.id) : Promise.resolve({ selection: '', pageText: '' })
      ])
      return {
        tab: { url, title, selection: content.selection, pageText: content.pageText },
        lists: bgState.lists || [{ key: '', label: 'Allgemein' }],
        prefs: bgState.prefs || { lastList: '', summarize: false },
        queueCount: bgState.queueCount || 0,
        hostError: bgState.hostError || ''
      }
    },
    submitClip(payload) {
      return sendRuntimeMessage({ type: 'clipper:submit', payload })
    },
    close() {
      window.close()
    }
  }
}

export async function initPopup(root, bridge) {
  const titleInput = root.querySelector('#clip-title')
  const urlEl = root.querySelector('#clip-url')
  const noteInput = root.querySelector('#clip-note')
  const summarizeInput = root.querySelector('#clip-summarize')
  const queueEl = root.querySelector('#clip-queue')
  const chooser = root.querySelector('#clip-lists')
  const saveBtn = root.querySelector('#clip-save')
  const errorEl = root.querySelector('#clip-error')

  let lists = [{ key: '', label: 'Allgemein' }]
  let selected = 0
  let submitting = false
  let tab = { url: '', title: '', selection: '', pageText: '' }

  const renderLists = () => {
    chooser.replaceChildren(
      ...lists.map((item, i) => {
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'clipper-list'
        btn.tabIndex = -1
        btn.dataset.index = String(i)
        btn.setAttribute('role', 'option')
        btn.setAttribute('aria-selected', String(i === selected))
        btn.textContent = item.label
        btn.title = item.key || item.label
        return btn
      })
    )
    const active = chooser.querySelector(`[data-index="${selected}"]`)
    if (active && typeof active.scrollIntoView === 'function') {
      active.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  }

  const select = (index) => {
    if (!lists.length) return
    selected = ((index % lists.length) + lists.length) % lists.length
    const options = chooser.querySelectorAll('[data-index]')
    options.forEach((el, i) => {
      el.setAttribute('aria-selected', String(i === selected))
    })
    const active = options[selected]
    if (active && typeof active.scrollIntoView === 'function') {
      active.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  }

  const submit = async () => {
    if (submitting) return
    if (!isHttpUrl(tab.url)) {
      errorEl.textContent = 'Nur http/https-Seiten können erfasst werden.'
      return
    }
    submitting = true
    saveBtn.disabled = true
    errorEl.textContent = ''
    try {
      const res = await bridge.submitClip({
        url: tab.url,
        title: titleInput.value,
        note: noteInput.value,
        list: lists[selected]?.key ?? '',
        summarize: Boolean(summarizeInput.checked),
        pageText: tab.pageText || '',
        selection: tab.selection || ''
      })
      if (res && res.ok) {
        bridge.close()
        return
      }
      errorEl.textContent = (res && res.error) || 'Clip konnte nicht übergeben werden.'
    } catch (err) {
      errorEl.textContent = err instanceof Error ? err.message : 'Clip konnte nicht übergeben werden.'
    } finally {
      submitting = false
      saveBtn.disabled = !isHttpUrl(tab.url)
    }
  }

  chooser.addEventListener('mousedown', (e) => e.preventDefault())
  chooser.addEventListener('click', (e) => {
    const item = e.target.closest?.('[data-index]')
    if (item) select(Number(item.dataset.index))
    noteInput.focus()
  })

  saveBtn.addEventListener('click', () => {
    void submit()
  })

  root.addEventListener('keydown', (e) => {
    const action = keyAction(e)
    if (!action) return
    if (action === 'next' || action === 'prev') {
      e.preventDefault()
      select(selected + (action === 'next' ? 1 : -1))
      return
    }
    if (action === 'cancel') {
      e.preventDefault()
      bridge.close()
      return
    }
    if (action === 'submit') {
      if (e.target === saveBtn) return
      e.preventDefault()
      void submit()
    }
  })

  const state = await bridge.getState()
  tab = state.tab || tab
  lists = Array.isArray(state.lists) && state.lists.length ? state.lists : [{ key: '', label: 'Allgemein' }]
  const preferred = state.prefs?.lastList ?? ''
  const preferredIdx = lists.findIndex((l) => l.key.toLowerCase() === String(preferred).toLowerCase())
  selected = preferredIdx >= 0 ? preferredIdx : 0

  titleInput.value = tab.title || ''
  urlEl.textContent = tab.url || ''
  urlEl.title = tab.url || ''
  summarizeInput.checked = Boolean(state.prefs?.summarize)
  if (tab.selection && !noteInput.value) {
    noteInput.value = tab.selection.replace(/\s+/g, ' ').trim().slice(0, 280)
  }

  if (state.queueCount > 0) {
    queueEl.hidden = false
    queueEl.textContent = `${state.queueCount} in Warteschlange`
  }

  renderLists()

  if (!isHttpUrl(tab.url)) {
    errorEl.textContent = 'Nur http/https-Seiten können erfasst werden.'
    saveBtn.disabled = true
    noteInput.disabled = true
    summarizeInput.disabled = true
  } else if (state.hostError) {
    errorEl.textContent = `${state.hostError} Clip wird lokal zwischengespeichert.`
  }

  noteInput.focus()

  return {
    select,
    submit,
    getSelected: () => lists[selected],
    getState: () => ({ tab, lists, selected })
  }
}

if (typeof chrome !== 'undefined' && chrome.runtime?.id && typeof document !== 'undefined') {
  const root = document.getElementById('clipper-root')
  if (root) void initPopup(root, createChromeBridge())
}
