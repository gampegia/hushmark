// MV3 service worker: Native Messaging bridge, offline retry queue, and context menus.
const HOST_NAME = 'ch.glm.hushmark.clipper'
const QUEUE_KEY = 'clipperQueue'
const LISTS_KEY = 'clipperCachedLists'
const PREFS_KEY = 'clipperPrefs'
const DEFAULT_LISTS = [{ key: '', label: 'Allgemein' }]

let flushing = null
let queueLock = Promise.resolve()

function withQueueLock(fn) {
  const run = queueLock.then(fn, fn)
  queueLock = run.then(
    () => undefined,
    () => undefined
  )
  return run
}

function storageGet(keys) {
  return new Promise((resolve) => chrome.storage.local.get(keys, resolve))
}

function storageSet(items) {
  return new Promise((resolve) => chrome.storage.local.set(items, resolve))
}

function sendNative(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendNativeMessage(HOST_NAME, message, (response) => {
      const err = chrome.runtime.lastError
      if (err) reject(new Error(err.message))
      else resolve(response)
    })
  })
}

function isHttpUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim())
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

async function updateBadge(count) {
  try {
    await chrome.action.setBadgeText({ text: count > 0 ? String(count) : '' })
    if (count > 0) {
      await chrome.action.setBadgeBackgroundColor({ color: '#3b6fe0' })
    }
  } catch {
    /* ignore badge errors */
  }
}

async function getQueue() {
  const data = await storageGet([QUEUE_KEY])
  return Array.isArray(data[QUEUE_KEY]) ? data[QUEUE_KEY] : []
}

async function setQueue(queue) {
  await storageSet({ [QUEUE_KEY]: queue })
  await updateBadge(queue.length)
}

async function enqueueClip(payload) {
  return withQueueLock(async () => {
    const queue = await getQueue()
    queue.push({
      id: crypto.randomUUID(),
      payload,
      attempts: 0,
      createdAt: Date.now()
    })
    await setQueue(queue)
    return queue.length
  })
}

async function flushQueue() {
  if (flushing) return flushing
  flushing = (async () => {
    while (true) {
      const item = await withQueueLock(async () => {
        const queue = await getQueue()
        return queue[0] ?? null
      })
      if (!item) break

      try {
        const res = await sendNative({ action: 'clip', id: item.id, ...item.payload })
        if (res && res.ok) {
          await withQueueLock(async () => {
            const updated = (await getQueue()).filter((q) => q.id !== item.id)
            await setQueue(updated)
          })
          continue
        }
        if (res && res.permanent) {
          console.warn('Hushmark Clipper dropped invalid item:', res.error)
          await withQueueLock(async () => {
            const updated = (await getQueue()).filter((q) => q.id !== item.id)
            await setQueue(updated)
          })
          continue
        }
        await withQueueLock(async () => {
          const current = await getQueue()
          const idx = current.findIndex((q) => q.id === item.id)
          if (idx >= 0) {
            current[idx].attempts = (current[idx].attempts || 0) + 1
            current[idx].lastError = (res && res.error) || 'Unbekannter Fehler'
            await setQueue(current)
          }
        })
        break
      } catch (err) {
        await withQueueLock(async () => {
          const current = await getQueue()
          const idx = current.findIndex((q) => q.id === item.id)
          if (idx >= 0) {
            current[idx].attempts = (current[idx].attempts || 0) + 1
            current[idx].lastError = err instanceof Error ? err.message : String(err)
            await setQueue(current)
          }
        })
        break
      }
    }
    return withQueueLock(async () => (await getQueue()).length)
  })().finally(() => {
    flushing = null
  })
  return flushing
}

async function fetchLists() {
  const stored = await storageGet([LISTS_KEY])
  const cached = Array.isArray(stored[LISTS_KEY]) && stored[LISTS_KEY].length ? stored[LISTS_KEY] : DEFAULT_LISTS
  try {
    const res = await sendNative({ action: 'list_lists' })
    if (res && res.ok && Array.isArray(res.lists) && res.lists.length) {
      await storageSet({ [LISTS_KEY]: res.lists })
      return { lists: res.lists, hostError: '' }
    }
    return { lists: cached, hostError: (res && res.error) || 'Hushmark-Listen nicht verfügbar.' }
  } catch {
    return { lists: cached, hostError: 'Hushmark Native Host nicht erreichbar.' }
  }
}

function registerContextMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'hushmark-clip-page',
      title: 'Seite in Hushmark merken',
      contexts: ['page']
    })
    chrome.contextMenus.create({
      id: 'hushmark-clip-link',
      title: 'Link in Hushmark merken',
      contexts: ['link']
    })
    chrome.contextMenus.create({
      id: 'hushmark-clip-selection',
      title: 'Auswahl in Hushmark merken',
      contexts: ['selection']
    })
  })
}

chrome.runtime.onInstalled.addListener(() => {
  registerContextMenus()
  void flushQueue()
})

chrome.runtime.onStartup.addListener(() => {
  void flushQueue()
})

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const url = info.linkUrl || info.pageUrl || tab?.url || ''
  if (!isHttpUrl(url)) return
  const title = info.linkUrl
    ? (info.selectionText || '').trim() || url
    : (tab?.title || '').trim() || url
  const note = info.linkUrl ? '' : info.selectionText ? info.selectionText.trim() : ''
  void (async () => {
    const data = await storageGet([PREFS_KEY])
    const prefs = data[PREFS_KEY] || { lastList: '', summarize: false }
    await enqueueClip({
      url,
      title,
      note,
      list: prefs.lastList || '',
      summarize: false
    })
    await flushQueue()
  })()
})

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== 'object') return false

  if (message.type === 'clipper:getState') {
    void (async () => {
      void flushQueue()
      const [{ lists, hostError }, data] = await Promise.all([
        fetchLists(),
        storageGet([PREFS_KEY, QUEUE_KEY])
      ])
      const prefs = data[PREFS_KEY] || { lastList: '', summarize: false }
      const queue = Array.isArray(data[QUEUE_KEY]) ? data[QUEUE_KEY] : []
      sendResponse({ lists, prefs, queueCount: queue.length, hostError })
    })()
    return true
  }

  if (message.type === 'clipper:submit') {
    const payload = message.payload
    if (!payload || !isHttpUrl(payload.url)) {
      sendResponse({ ok: false, error: 'Nur http/https-Seiten können erfasst werden.' })
      return false
    }
    void (async () => {
      await storageSet({
        [PREFS_KEY]: {
          lastList: typeof payload.list === 'string' ? payload.list : '',
          summarize: Boolean(payload.summarize)
        }
      })
      await enqueueClip(payload)
      void flushQueue()
      sendResponse({ ok: true, accepted: true })
    })()
    return true
  }

  if (message.type === 'clipper:flushQueue') {
    void (async () => {
      const queueCount = await flushQueue()
      sendResponse({ ok: true, queueCount })
    })()
    return true
  }

  return false
})
