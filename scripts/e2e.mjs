// Automatischer Oberflächentest mit der echten App.
// Startet die gebaute App mit einem Test-Notizordner, tippt, beendet hart (wie Absturz) und prüft die Dateien.
// Aufruf: npm run build && node scripts/e2e.mjs [screenshot-ordner]
import { _electron as electron } from 'playwright-core'
import electronPath from 'electron'
import { existsSync, mkdtempSync, readFileSync, readdirSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile, execSync } from 'node:child_process'
import { callTool, runSmoke } from './mcp-smoke.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
// Nach hartem Abschuss liegengebliebene Kindprozesse dieser Electron-Version aufräumen
const killOrphans = () => {
  try {
    const rootPrefix = root.endsWith(sep) ? root : `${root}${sep}`
    execSync(
      `powershell -NoProfile -Command "Get-Process electron -EA 0 | Where-Object { $_.Path -and ($_.Path.StartsWith($env:HUSHMARK_ROOT, 'OrdinalIgnoreCase') -or $_.Path -like '*hushmark*') } | Stop-Process -Force"`,
      { env: { ...process.env, HUSHMARK_ROOT: rootPrefix }, stdio: 'ignore' }
    )
  } catch {}
}
const shots = process.argv[2] ?? join(root, 'out', 'e2e')
mkdirSync(shots, { recursive: true })
const testDir = mkdtempSync(join(tmpdir(), 'hushmark-e2e-'))
const vault = join(testDir, 'vault')
const env = { ...process.env, HUSHMARK_TEST_DIR: testDir }
delete env.ELECTRON_RUN_AS_NODE

let failed = 0
const check = (ok, label) => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${label}`)
  if (!ok) failed++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
// Polls pred() every 50 ms until truthy, up to timeoutMs.
async function waitFor(pred, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const v = await pred()
    if (v) return v
    await sleep(50)
  }
  return await pred()
}
// State-based helpers so keystrokes never race IPC or focus transitions.
const waitForFocus = (page, selector) =>
  page.waitForFunction((sel) => !!document.activeElement?.closest(sel), selector)
const waitForNewNote = (page, tabsBefore) =>
  page.waitForFunction((n) => {
    const title = document.querySelector('.note-view.active .note-title')
    return document.querySelectorAll('.tab').length > n && title && document.activeElement === title && title.value === ''
  }, tabsBefore)
const waitForEditorFocus = (page) => waitForFocus(page, '.note-view.active .tiptap')
const waitForEditorText = (page, text) =>
  page.waitForFunction((t) => document.querySelector('.note-view.active .tiptap')?.textContent.includes(t), text)
const typeTitleAndEnterEditor = async (page, title) => {
  await page.keyboard.type(title)
  await page.waitForFunction((t) => document.querySelector('.note-view.active .note-title')?.value === t, title)
  await page.keyboard.press('Enter')
  await waitForEditorFocus(page)
}
const createNote = async (page, title, body) => {
  const tabsBefore = await page.locator('.tab').count()
  await page.click('#new-note')
  await waitForNewNote(page, tabsBefore)
  await typeTitleAndEnterEditor(page, title)
  if (body) {
    await page.keyboard.type(body)
    await waitForEditorText(page, body)
  }
}
const openPalette = async (page, query = '') => {
  await page.waitForSelector('.overlay', { state: 'detached' })
  await page.keyboard.press('Control+Shift+P')
  await waitForFocus(page, '.overlay .palette-input')
  if (query) {
    await page.keyboard.type(query)
    await page.waitForFunction((q) => document.querySelector('.overlay .palette-input')?.value === q, query)
  }
}
// Wartet auf das Autospeichern: prüft alle 100 ms, bis die Datei existiert und pred(text) gilt, höchstens 5 s.
// path: Pfad oder Funktion, die den Pfad (oder null) liefert. Gibt den letzten Text zurück ('' ohne Datei).
async function waitForFile(path, pred = () => true) {
  let text = ''
  for (let i = 0; i <= 50; i++) {
    const p = typeof path === 'function' ? path() : path
    text = p && existsSync(p) ? readFileSync(p, 'utf8') : ''
    if (p && existsSync(p) && pred(text)) return text
    await sleep(100)
  }
  return text
}
// Sucht eine .md-Datei rekursiv im Notizordner (ohne versteckte Ordner), gibt den absoluten Pfad oder null zurück
const findMd = (name, dir = vault) => {
  for (const f of readdirSync(dir)) {
    if (f.startsWith('.')) continue
    const p = join(dir, f)
    if (statSync(p).isDirectory()) {
      const hit = findMd(name, p)
      if (hit) return hit
    } else if (f === name) return p
  }
  return null
}

// Sucht das Fenster mit der gegebenen Seite (index.html = Hauptfenster, capture.html = Erfassen), bis 10 s
async function findWindow(app, file) {
  for (let i = 0; i < 200; i++) {
    const hit = app.windows().find((w) => w.url().endsWith(file))
    if (hit) return hit
    await sleep(50)
  }
  throw new Error(`Fenster ${file} nicht gefunden`)
}
const trigger = (app) => app.evaluate(({ app }) => app.emit('hushmark-test-capture'))
const winStates = (app) =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => ({ url: w.webContents.getURL(), visible: w.isVisible() })))
const isVisible = async (app, file) => (await winStates(app)).find((w) => w.url.endsWith(file))?.visible
const readConfig = () => JSON.parse(readFileSync(join(testDir, 'userdata', 'config.json'), 'utf8'))

async function launch() {
  const app = await electron.launch({ args: [root], env, cwd: root })
  const win = await findWindow(app, 'index.html')
  await win.setViewportSize({ width: 1280, height: 800 }).catch(() => {})
  await win.waitForSelector('#tree')
  // Testmodus: kein Hushmark-Fenster darf dem Benutzer den Fokus wegnehmen
  await app.evaluate(({ app }) => {
    globalThis.__focusTaken = 0
    app.on('browser-window-focus', () => globalThis.__focusTaken++)
  })
  await sleep(400)
  return { app, win }
}
const focusTaken = (app) =>
  app.evaluate(({ BrowserWindow }) => globalThis.__focusTaken + BrowserWindow.getAllWindows().filter((w) => w.isFocused()).length)

// ---------- 0. Build: KaTeX-Schriften als lokale Dateien (CSP blockiert data:- und Fremd-Schriften) ----------
{
  const dir = join(root, 'out', 'renderer', 'assets')
  const assets = existsSync(dir) ? readdirSync(dir) : []
  check(assets.some((f) => /^KaTeX_Main-Regular.*\.woff2$/.test(f)), 'KaTeX-Schriften als Dateien gebaut')
  const css = assets.filter((f) => f.endsWith('.css')).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n')
  check(!/url\(\s*['"]?(?:https?:|data:)/.test(css), 'Gebautes CSS ohne http- oder data:-URLs')
}

// ---------- 1. Start ----------
let { app, win } = await launch()
await win.screenshot({ path: join(shots, '1-leer.png') })
check(existsSync(join(vault, 'Inbox')), 'Notizordner + Inbox angelegt')

// ---------- 2. Neue Notiz mit Titel + Formatierung ----------
await createNote(win, 'Meeting: Q4?')
await win.keyboard.type('## Agenda')
await win.keyboard.press('Enter')
await win.keyboard.type('[] Budget besprechen')
await win.keyboard.press('Enter')
await win.keyboard.type('Termin festlegen')
await win.keyboard.press('Enter')
await win.keyboard.press('Enter')
await win.keyboard.type('Wichtig: Deadline ist Freitag. Doku: https://example.com ')
await waitForEditorText(win, 'https://example.com')
// letztes Wort markieren und per Ribbon markieren (Highlight)
await win.keyboard.press('Shift+Home')
await win.click('button.rb[title^="Fett"]')
await waitForFile(join(vault, 'Meeting Q4.md'), (t) => t.includes('**'))

const files = readdirSync(vault).filter((f) => f.endsWith('.md'))
check(files.includes('Meeting Q4.md'), `Dateiname aus Titel: ${files.join(', ')}`)
const text = existsSync(join(vault, 'Meeting Q4.md')) ? readFileSync(join(vault, 'Meeting Q4.md'), 'utf8') : ''
console.log('----- Dateiinhalt -----\n' + text + '-----------------------')
check(text.includes('title: "Meeting: Q4?"') || text.includes("title: 'Meeting: Q4?'"), 'Titel im Frontmatter')
check(text.includes('## Agenda'), 'Überschrift gespeichert')
check(text.includes('- [ ] Budget besprechen'), 'Checkliste gespeichert')
check(text.includes('**'), 'Fett über Ribbon gespeichert')
await win.screenshot({ path: join(shots, '2-notiz.png') })

// ---------- 3. Ordner anlegen ----------
await win.click('#new-folder')
await waitForFocus(win, '.dialog input')
await win.keyboard.type('Projekte')
await win.keyboard.press('Enter')
await waitFor(() => existsSync(join(vault, 'Projekte')))
await win.waitForSelector('.tree-row:has-text("Projekte")')
check(existsSync(join(vault, 'Projekte')), 'Ordner angelegt')

// ---------- 4. Zweite Notiz aus Vorlage im Ordner (Tabs) ----------
await win.click('#new-note-menu')
await win.click('.menu-item:has-text("Meeting")')
await win.waitForFunction(() => document.querySelectorAll('.tab').length === 2)
await waitForEditorFocus(win)
await win.keyboard.type('Alice, Bob')
await waitForFile(() => {
  const f = readdirSync(join(vault, 'Projekte')).find((n) => n.startsWith('Meeting '))
  return f ? join(vault, 'Projekte', f) : null
}, (t) => t.includes('Alice, Bob'))
const projFiles = readdirSync(join(vault, 'Projekte'))
check(projFiles.some((f) => f.startsWith('Meeting ')), `Notiz aus Vorlage im ausgewählten Ordner: ${projFiles.join(', ')}`)
check((await win.locator('.tab').count()) === 2, 'Zwei Tabs offen')
await win.screenshot({ path: join(shots, '3-vorlage.png') })

// ---------- 5. Harter Absturz direkt nach dem Tippen ----------
check((await focusTaken(app)) === 0, 'Kein Fenster hat den Fokus genommen (erster Start)')
await win.keyboard.type(' NACH-ABSTURZ-DA')
await sleep(700)
app.process().kill('SIGKILL')
await sleep(2500)
const tplFile = readdirSync(join(vault, 'Projekte')).find((f) => f.startsWith('Meeting '))
killOrphans()
const after = readFileSync(join(vault, 'Projekte', tplFile), 'utf8')
check(after.includes('NACH-ABSTURZ-DA'), 'Text überlebt harten Absturz (0,7 s nach Tippen)')
check(!readdirSync(join(vault, 'Projekte')).some((f) => f.endsWith('.tmp')), 'Keine Temp-Dateien liegen geblieben')

// ---------- 6. Neustart: Tabs wiederhergestellt ----------
;({ app, win } = await launch())
await waitFor(async () => (await win.locator('.tab').count()) === 2)
check((await win.locator('.tab').count()) === 2, 'Tabs nach Neustart wiederhergestellt')
await win.screenshot({ path: join(shots, '4-neustart.png') })

// ---------- 7. Suche ----------
await win.keyboard.press('Control+Shift+F')
await waitForFocus(win, '.overlay .search-input')
await win.keyboard.type('freitag')
await win.waitForSelector('.search-hit')
check((await win.locator('.search-hit').count()) === 1, 'Volltextsuche findet Notiz')
await win.screenshot({ path: join(shots, '5-suche.png') })
await win.keyboard.press('Escape')
await win.waitForSelector('.overlay', { state: 'detached' })

// ---------- 7b. Bild per Einfügen (wie Ctrl+V eines Screenshots) ----------
const iconB64 = readFileSync(join(root, 'resources', 'icon.png')).toString('base64')
await win.evaluate(async (b64) => {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
  const dt = new DataTransfer()
  dt.items.add(new File([bytes], 'image.png', { type: 'image/png' }))
  const target = document.querySelector('.note-view.active .tiptap')
  target.focus()
  target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
}, iconB64)
const activePath = await win.evaluate(() => document.querySelector('.tab.active')?.getAttribute('title'))
const assetDir = join(vault, activePath.includes('/') ? activePath.slice(0, activePath.lastIndexOf('/')) : '', '_assets')
await waitForFile(join(vault, activePath), (t) => /!\[\]\(_assets\/[\w-]+\.png\)/.test(t))
await win.waitForFunction(() => {
  const img = document.querySelector('.note-view.active .tiptap img:not(.ProseMirror-separator)')
  return !!img && img.complete && img.naturalWidth > 0
})
const assets = existsSync(assetDir) ? readdirSync(assetDir) : []
check(assets.length === 1, `Bild in _assets gespeichert: ${assets.join(', ')}`)
const imgOk = await win.evaluate(() => {
  const img = document.querySelector('.note-view.active .tiptap img:not(.ProseMirror-separator)')
  return !!img && img.complete && img.naturalWidth > 0
})
check(imgOk, 'Bild wird im Editor angezeigt')
const noteText = readFileSync(join(vault, activePath), 'utf8')
check(/!\[\]\(_assets\/[\w-]+\.png\)/.test(noteText), 'Bild-Link relativ in der .md-Datei')
await win.screenshot({ path: join(shots, '5b-bild.png') })

// ---------- 7c. Notiz-Links ----------
await createNote(win, 'Linkziel', 'Zieltext')
await waitForFile(() => findMd('Linkziel.md'), (t) => t.includes('Zieltext'))
await win.waitForSelector('.tree-row:has-text("Linkziel")')
// Ziel-Tab schliessen: sonst würde der Klick nur den offenen Tab aktivieren (ein Tab pro Notiz)
const tabsBeforeClose = await win.locator('.tab').count()
await win.keyboard.press('Control+W')
await win.waitForFunction((n) => document.querySelectorAll('.tab').length < n, tabsBeforeClose)
await createNote(win, 'Linkquelle', 'Siehe ')
await win.keyboard.press('Control+K')
await waitForFocus(win, '.lp-search')
await win.keyboard.type('Linkziel')
await win.waitForSelector('.lp-row.focus:has-text("Linkziel")')
await win.keyboard.press('Enter')
await waitForFile(() => findMd('Linkquelle.md'), (t) => t.includes('[Linkziel](Linkziel.md)'))
const srcFile = findMd('Linkquelle.md')
check(!!srcFile && readFileSync(srcFile, 'utf8').includes('[Linkziel](Linkziel.md)'), 'Link in Standardform gespeichert')

const tabsBefore = await win.locator('.tab').count()
await win.click('.note-view.active .tiptap a:has-text("Linkziel")')
await win.waitForSelector('.tab.active .tab-title:text-is("Linkziel")')
check(
  (await win.locator('.tab.active .tab-title').innerText()).trim() === 'Linkziel' && (await win.locator('.tab').count()) === tabsBefore,
  'Klick auf Link öffnet Notiz im selben Tab'
)
check(await win.locator('.nav-back').isEnabled(), 'Zurück-Pfeil ist aktiv')
await win.keyboard.press('Alt+ArrowLeft')
await win.waitForSelector('.tab.active .tab-title:text-is("Linkquelle")')
check((await win.locator('.tab.active .tab-title').innerText()).trim() === 'Linkquelle', 'Alt+← geht zurück')
await win.keyboard.press('Alt+ArrowRight')
await win.waitForSelector('.tab.active .tab-title:text-is("Linkziel")')
check((await win.locator('.tab.active .tab-title').innerText()).trim() === 'Linkziel', 'Alt+→ geht wieder vor')
await win.keyboard.press('Alt+ArrowLeft')
await win.waitForSelector('.tab.active .tab-title:text-is("Linkquelle")')

// Link-Auswahl per Ctrl+K: Screenshot, Escape schliesst sie, Fokus zurück im Editor
await win.evaluate(() => document.querySelector('.note-view.active .tiptap').focus())
await win.keyboard.press('Control+End')
await win.keyboard.press('Control+K')
await waitForFocus(win, '.lp-search')
await win.screenshot({ path: join(shots, '5d-picker.png') })
await win.keyboard.press('Escape')
await win.waitForSelector('.link-picker', { state: 'detached' })
check((await win.locator('.link-picker').count()) === 0, 'Escape schliesst die Link-Auswahl')
check(
  await win.evaluate(() => !!document.activeElement?.closest('.note-view.active .tiptap')),
  'Fokus ist nach Escape wieder im Editor'
)

// Umbenennen über den Explorer; die Ziel-Notiz ist dabei in keinem Tab offen
check((await win.locator('.tab', { hasText: 'Linkziel' }).count()) === 0, 'Ziel-Notiz ist beim Umbenennen in keinem Tab offen')
await win.click('.tree-row:has-text("Linkziel")', { button: 'right' })
await win.click('.menu-item:has-text("Umbenennen")')
await waitForFocus(win, '.dialog input')
await win.keyboard.press('Control+A')
await win.keyboard.type('Linkziel Neu')
await win.keyboard.press('Enter')
await waitForFile(() => findMd('Linkquelle.md'), (t) => t.includes('[Linkziel Neu]'))
await win.waitForSelector('.note-view.active .tiptap a:has-text("Linkziel Neu")')
check(readFileSync(findMd('Linkquelle.md'), 'utf8').includes('[Linkziel Neu](Linkziel%20Neu.md)'), 'Umbenennen aktualisiert Link in anderer Notiz')
check((await win.locator('.note-view.active .tiptap a').first().innerText()).trim() === 'Linkziel Neu', 'Offener Tab zeigt neuen Linktext')
await win.screenshot({ path: join(shots, '5c-links.png') })

// ---------- 7d. Formeln: KaTeX-Darstellung, Klick öffnet den Quelltext ----------
await createNote(win, 'Formeln')
await win.keyboard.type('Fläche $x^2$ fertig')
await waitForFile(() => findMd('Formeln.md'), (t) => t.includes('Fläche $x^2$ fertig'))
const mathFile = findMd('Formeln.md')
check(!!mathFile && readFileSync(mathFile, 'utf8').includes('Fläche $x^2$ fertig'), 'Getippte Formel als $x^2$ gespeichert')
check((await win.locator('.note-view.active .tiptap .math-inline .math-render .katex').count()) === 1, 'Formel wird mit KaTeX dargestellt')
check(
  await win.evaluate(async () => {
    await document.fonts.ready
    return document.fonts.check('16px KaTeX_Main')
  }),
  'KaTeX-Schrift lokal geladen'
)
await win.screenshot({ path: join(shots, '5e-formel.png') })
await win.click('.note-view.active .tiptap .math-inline')
await win.waitForSelector('.note-view.active .tiptap input.math-source')
check((await win.inputValue('.note-view.active .tiptap input.math-source')) === 'x^2', 'Klick öffnet den Quelltext der Formel')
await win.screenshot({ path: join(shots, '5f-formel-bearbeiten.png') })
await win.fill('.note-view.active .tiptap input.math-source', 'y^3')
await win.press('.note-view.active .tiptap input.math-source', 'Enter')
await waitForFile(mathFile, (t) => t.includes('$y^3$'))
check(readFileSync(mathFile, 'utf8').includes('Fläche $y^3$ fertig'), 'Bearbeitete Formel gespeichert')
check((await win.locator('.note-view.active .tiptap input.math-source').count()) === 0, 'Enter schliesst den Quelltext')
// A formula with an escaped dollar saves, and opening it again then Enter closes it unchanged.
await win.click('.note-view.active .tiptap .math-inline')
await win.waitForSelector('.note-view.active .tiptap input.math-source')
await win.fill('.note-view.active .tiptap input.math-source', '\\$5')
await win.press('.note-view.active .tiptap input.math-source', 'Enter')
await waitForFile(mathFile, (t) => t.includes('$\\$5$'))
check(readFileSync(mathFile, 'utf8').includes('Fläche $\\$5$ fertig'), 'Formel mit \\$ gespeichert')
await win.click('.note-view.active .tiptap .math-inline')
await win.waitForSelector('.note-view.active .tiptap input.math-source')
await win.press('.note-view.active .tiptap input.math-source', 'Enter')
check((await win.locator('.note-view.active .tiptap input.math-source').count()) === 0, 'Unveränderte Formel mit \\$ schliesst mit Enter')
check(readFileSync(mathFile, 'utf8').includes('Fläche $\\$5$ fertig'), 'Unveränderte Formel mit \\$ bleibt in der Datei gleich')

// ---------- 7e. KI-Antwort einfügen (Auswahl aus ChatGPT mit KaTeX) ----------
await createNote(win, 'Eingefuegt')
const aiHtml = readFileSync(join(root, 'tests', 'fixtures', 'paste', 'chatgpt-selection.html'), 'utf8')
await win.evaluate((html) => {
  const dt = new DataTransfer()
  dt.setData('text/html', html)
  dt.setData('text/plain', 'Energie und Masse')
  const target = document.querySelector('.note-view.active .tiptap')
  target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
}, aiHtml)
await waitForFile(() => findMd('Eingefuegt.md'), (t) => t.includes('$E = mc^2$'))
const pasteFile = findMd('Eingefuegt.md')
const pasted = pasteFile ? readFileSync(pasteFile, 'utf8') : ''
check(pasted.includes('$E = mc^2$') && pasted.includes('$$\n\\int_0^1 x\\,dx = \\frac{1}{2}\n$$'), 'Eingefügte Formeln als $ und $$ gespeichert')
check(pasted.includes('```python') && pasted.includes('**Joule**') && !pasted.includes('katex'), 'Code, Fett und Tabelle ohne KaTeX-Reste gespeichert')
check((await win.locator('.note-view.active .tiptap .math-render .katex').count()) === 3, 'Eingefügte Formeln mit KaTeX dargestellt')
const codeColors = await win.evaluate(() => {
  const kw = document.querySelector('.note-view.active .tiptap pre code [class*="hljs-"]')
  if (!kw) return null
  const probe = document.createElement('span')
  probe.style.color = getComputedStyle(document.documentElement).getPropertyValue('--code-keyword')
  document.body.append(probe)
  const tokenColors = ['keyword', 'function', 'type', 'attr', 'string', 'number', 'comment', 'meta'].map((t) => {
    probe.style.color = `var(--code-${t})`
    return getComputedStyle(probe).color
  })
  probe.remove()
  return { color: getComputedStyle(kw).color, tokenColors }
})
check(!!codeColors && codeColors.tokenColors.includes(codeColors.color), 'Python-Codeblock zeigt Syntaxfarben aus den Tokens')
await win.screenshot({ path: join(shots, '5g-einfuegen.png') })

// ---------- 7e2. Markdown aus Claude einfügen, Formel bearbeiten, gespeicherte Datei prüfen ----------
await createNote(win, 'Formeln Markdown')
const aiMd = readFileSync(join(root, 'tests', 'fixtures', 'paste', 'claude-copy.md'), 'utf8')
await win.click('.note-view.active .tiptap')
await win.evaluate((md) => {
  const dt = new DataTransfer()
  dt.setData('text/plain', md)
  const target = document.querySelector('.note-view.active .tiptap')
  target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
}, aiMd)
await win.waitForSelector('.note-view.active .tiptap .math-block .katex')
check((await win.locator('.note-view.active .tiptap h1').count()) === 1 && (await win.locator('.note-view.active .tiptap .math-inline').count()) >= 1, 'Eingefügtes Markdown: Überschrift und Formel dargestellt')
check((await win.locator('.note-view.active .tiptap .math-block .katex').count()) === 1, 'Eingefügte Blockformel dargestellt')
await win.click('.note-view.active .tiptap .math-inline')
await win.waitForSelector('.note-view.active .tiptap input.math-source')
await win.fill('.note-view.active .tiptap input.math-source', 'a+b')
await win.press('.note-view.active .tiptap input.math-source', 'Enter')
await waitForFile(() => findMd('Formeln Markdown.md'), (t) => t.includes('$a+b$'))
const mdFile = findMd('Formeln Markdown.md')
const mdSaved = mdFile ? readFileSync(mdFile, 'utf8') : ''
check(mdSaved.includes('$a+b$'), 'Bearbeitete Formel als $a+b$ gespeichert')
check(/^\$\$$/m.test(mdSaved), 'Blockformel als $$-Zeilen gespeichert')
check(mdSaved.includes('```python') && !mdSaved.includes('\\[') && !mdSaved.includes('katex'), 'Codeblock mit Sprache gespeichert, keine Block-Klammern und keine KaTeX-Reste')
check(mdSaved.includes('`\\(c\\)`') && !mdSaved.replace('`\\(c\\)`', '').includes('\\('), 'Formeln außerhalb von Code ohne Klammer-Schreibweise, Code unverändert')
check(mdSaved.includes('kostet $5 und ein Zirkel $10'), 'Preise mit $ bleiben Text')
await win.screenshot({ path: join(shots, '9-formeln.png') })

// ---------- 7f. Callouts: Kasten mit Icon, leerer Titel zeigt den deutschen Standardtitel ----------
await createNote(win, 'Hinweise')
const calloutMd = '> [!WARNING] Achtung\n> Text\n\n> [!TIP]\n> Leer'
await win.evaluate((text) => {
  const dt = new DataTransfer()
  dt.setData('text/plain', text)
  const target = document.querySelector('.note-view.active .tiptap')
  target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
}, calloutMd)
await waitForFile(() => findMd('Hinweise.md'), (t) => t.includes(calloutMd))
const callout = await win.evaluate(() => {
  const box = document.querySelector('.note-view.active .tiptap .callout[data-callout="warning"]')
  const tip = document.querySelector('.note-view.active .tiptap .callout[data-callout="tip"]')
  const icon = box?.querySelector('.callout-icon svg')
  return {
    icon: !!icon,
    title: box?.querySelector('.callout-title')?.textContent,
    bg: box ? getComputedStyle(box).backgroundColor : '',
    iconColor: icon ? getComputedStyle(icon).color : '',
    tokens: ['warning', 'warning-bg'].map((t) => {
      const probe = document.createElement('span')
      probe.style.color = `var(--callout-${t})`
      document.body.append(probe)
      const c = getComputedStyle(probe).color
      probe.remove()
      return c
    }),
    label: tip ? getComputedStyle(tip, '::before').content : ''
  }
})
check(callout.icon && callout.title === 'Achtung' && callout.iconColor === callout.tokens[0] && callout.bg === callout.tokens[1], 'Callout als Kasten mit Icon und Titel dargestellt')
check(callout.label === '"Tipp"', 'Leerer Callout-Titel zeigt "Tipp" an')
check((readFileSync(findMd('Hinweise.md'), 'utf8')).includes(calloutMd), 'Callouts unverändert gespeichert (ohne Standardtitel)')
await win.screenshot({ path: join(shots, '5h-callouts.png') })
// Caret around the non-editable icon: arrow keys move between title and body text, never into
// the icon or in front of it.
const caretAt = () =>
  win.evaluate(() => {
    const sel = document.getSelection()
    const n = sel?.anchorNode
    const el = n ? (n.nodeType === 1 ? n : n.parentElement) : null
    if (!el) return 'none'
    if (el.closest('.callout-icon')) return 'icon'
    const box = el.closest('.callout')
    if (box && !el.closest('.callout-body')) return 'box'
    if (el.closest('.callout-title')) return `title:${box.getAttribute('data-callout')}`
    const p = el.closest('p')
    return p ? `p:${p.textContent}:${sel.anchorOffset === 0 ? 'start' : 'end'}` : el.tagName
  })
await win.evaluate(() => {
  const leer = [...document.querySelectorAll('.note-view.active .tiptap .callout p')].find((p) => p.textContent === 'Leer')
  leer.closest('.tiptap').focus()
  document.getSelection().collapse(leer.firstChild, 0)
})
await sleep(100)
const caretSteps = [['ArrowLeft', 'title:tip'], ['ArrowLeft', 'p:Text:end'], ['ArrowDown', 'title:tip'], ['ArrowUp', 'p:Text:end'], ['ArrowRight', 'title:tip'], ['ArrowUp', 'p:Text:end']]
const caretSeen = []
for (const [k] of caretSteps) {
  await win.keyboard.press(k)
  await sleep(80)
  caretSeen.push(await caretAt())
}
const caretWant = caretSteps.map(([, w]) => w)
check(caretSeen.every((c, i) => c === caretWant[i] || (caretWant[i].startsWith('p:Text') && c.startsWith('p:Text'))), `Pfeiltasten springen am Callout-Icon vorbei (${caretSeen.join(', ')})`)
// Title start of the first callout: Left and Up stay in the text, never in or before the icon
await win.evaluate(() => {
  const title = document.querySelector('.note-view.active .tiptap .callout[data-callout="warning"] .callout-title')
  document.getSelection().collapse(title.firstChild, 0)
})
await sleep(100)
const edge = []
for (const k of ['ArrowLeft', 'ArrowUp']) {
  await win.keyboard.press(k)
  await sleep(80)
  edge.push(await caretAt())
}
check(edge.every((c) => c !== 'icon' && c !== 'box' && c !== 'none'), `Caret am Titelanfang bleibt im Text (${edge.join(', ')})`)

// ---------- 7g. Fussnoten: Nummer an Verweis und Definition, Öffnen speichert nichts ----------
const fnFile = join(vault, 'Fussnoten.md')
const fnMd = 'Satz mit Fussnotenverweis[^a].\n\n[^a]: Die Definition.\n'
writeFileSync(fnFile, fnMd)
const fnMtime = statSync(fnFile).mtimeMs
await win.waitForSelector('.tree-row:has-text("Fussnoten")')
await win.keyboard.press('Control+Shift+F')
await waitForFocus(win, '.overlay .search-input')
await win.keyboard.type('Fussnotenverweis')
await win.waitForSelector('.search-hit')
await win.click('.search-hit')
await win.waitForSelector('.note-view.active .tiptap .footnote-ref')
await sleep(900) // negative check: opening must not trigger autosave
const fn = await win.evaluate(() => ({
  ref: document.querySelector('.note-view.active .tiptap .footnote-ref')?.getAttribute('data-n'),
  def: document.querySelector('.note-view.active .tiptap .footnote-def')?.getAttribute('data-n'),
  shown: getComputedStyle(document.querySelector('.note-view.active .tiptap .footnote-ref'), '::after').content
}))
check(fn.ref === '1' && fn.def === '1' && fn.shown === '"1"', `Fussnote zeigt ihre Nummer (${JSON.stringify(fn)})`)
check(readFileSync(fnFile, 'utf8') === fnMd && statSync(fnFile).mtimeMs === fnMtime, 'Öffnen einer Notiz mit Fussnoten speichert nichts')
await win.screenshot({ path: join(shots, '5i-fussnoten.png') })

// ---------- 9. Schnell erfassen ----------
await win.click('#new-folder')
await waitForFocus(win, '.dialog input')
await win.keyboard.type('Projekt Ä')
await win.keyboard.press('Enter')
await win.waitForSelector('.tree-row:has-text("Projekt Ä")')
await win.click('.tree-row:has-text("Projekt Ä")', { button: 'right' })
await win.click('.menu-item:has-text("Dump-Liste hier anlegen")')
const dumpFile = join(vault, 'Projekte', 'Projekt Ä', 'Dump.md')
await waitForFile(dumpFile, (t) => t.includes('dump: true'))
await win.waitForSelector('.tab.active .tab-title:text-is("Dump")')
check(existsSync(dumpFile) && readFileSync(dumpFile, 'utf8').includes('dump: true'), 'Dump-Liste angelegt (dump: true)')
check((await win.locator('.tab.active .tab-title').innerText()).trim() === 'Dump', 'Dump-Liste als Tab geöffnet')

const hideMain = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('index.html')).hide())
const showMain = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('index.html')).showInactive())
// Background mode: the capture window never has OS focus, so BrowserWindow.blur() fires nothing.
// Fire the blur on both sides like a real click away: the page saves the draft, main hides.
const blurCapture = async (page) => {
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('capture.html')).emit('blur'))
}

// Erfassen bei verstecktem Hauptfenster
await hideMain()
const t0 = Date.now()
await trigger(app)
const cap = await findWindow(app, 'capture.html')
await cap.waitForFunction(() => document.activeElement?.id === 'capture-input')
const ms = Date.now() - t0
console.log(`Erfassen-Fenster bereit nach ${ms} ms`)
check(ms < 500, `Erfassen-Fenster tippbereit in unter 500 ms (${ms} ms)`)
check((await isVisible(app, 'index.html')) === false && (await isVisible(app, 'capture.html')) === true, 'Hauptfenster bleibt versteckt, Erfassen-Fenster sichtbar')
check(
  await cap.evaluate(() => {
    const mic = document.getElementById('capture-mic')
    return (
      !!mic &&
      mic.tabIndex === -1 &&
      mic.getAttribute('aria-label') === 'Diktieren (Ctrl+M)' &&
      mic.dataset.state === 'idle'
    )
  }),
  'Diktieren-Button im Erfassen-Fenster vorhanden'
)
await cap.keyboard.type('Erste Idee')
await cap.keyboard.press('Enter')
const globalFile = join(vault, 'Inbox', 'Allgemein.md')
const globalText = await waitForFile(globalFile, (t) => t.includes('- [ ] Erste Idee'))
await waitFor(async () => (await isVisible(app, 'capture.html')) === false)
check(globalText.includes('dump: global') && globalText.includes('- [ ] Erste Idee'), 'Allgemein-Liste angelegt, Eintrag gespeichert')
check((await isVisible(app, 'capture.html')) === false && (await isVisible(app, 'index.html')) === false, 'Erfassen-Fenster zu, Hauptfenster weiter versteckt')

// Liste im Tab mit ungespeicherter Eingabe
await showMain()
await win.click('.note-view.active .tiptap')
await waitForEditorFocus(win)
await win.keyboard.press('Control+End')
await win.keyboard.type('Ungespeichert')
await waitForEditorText(win, 'Ungespeichert')
await trigger(app)
await cap.waitForFunction(() => document.activeElement?.id === 'capture-input')
await cap.keyboard.press('Tab')
await cap.keyboard.type('Zweite Idee')
await cap.keyboard.press('Enter')
await waitForFile(dumpFile, (t) => t.includes('Ungespeichert') && t.includes('- [ ] Zweite Idee'))
const dumpText = readFileSync(dumpFile, 'utf8')
check(dumpText.includes('Ungespeichert') && dumpText.includes('- [ ] Zweite Idee'), 'Eintrag in Tab-Liste: ungespeicherte Eingabe bleibt')
const tabText = await win.locator('.note-view.active .tiptap').innerText()
check(tabText.includes('Ungespeichert') && tabText.includes('Zweite Idee'), 'Tab zeigt Eingabe und neuen Eintrag')
check((await win.locator('.toast', { hasText: 'ausserhalb' }).count()) === 0, 'Kein „ausserhalb geändert“-Hinweis')

// Entwurf bei Fokusverlust
await trigger(app)
await cap.waitForFunction(() => document.activeElement?.id === 'capture-input')
await cap.keyboard.type('Entwurf')
await cap.keyboard.press('Tab')
await blurCapture(cap)
await waitFor(async () => (await isVisible(app, 'capture.html')) === false && readConfig().capture?.draft?.text === 'Entwurf')
const draft = readConfig().capture?.draft
check(draft?.text === 'Entwurf' && draft?.list === 'Projekte/Projekt Ä/Dump.md', `Entwurf in der Konfiguration: ${JSON.stringify(draft)}`)
check((await isVisible(app, 'capture.html')) === false, 'Fokusverlust versteckt das Erfassen-Fenster')
await trigger(app)
await cap.waitForFunction(() => document.activeElement?.id === 'capture-input')
check((await cap.inputValue('#capture-input')) === 'Entwurf', 'Entwurf wird wiederhergestellt')
check((await cap.locator('.capture-list[aria-selected="true"]').innerText()).trim() === 'Projekt Ä', 'Gewählte Liste wiederhergestellt')
await cap.screenshot({ path: join(shots, '7-erfassen.png') })
await cap.keyboard.press('Escape')
await waitFor(async () => (await isVisible(app, 'capture.html')) === false && readConfig().capture?.draft === null)
check((await isVisible(app, 'capture.html')) === false, 'Escape schliesst das Erfassen-Fenster')
check(readConfig().capture?.draft === null, 'Escape verwirft den Entwurf')

// Abhaken verschiebt nach „Erledigt“, ein Undo-Schritt
await win.click('.note-view.active ul[data-type="taskList"] > li:has-text("Zweite Idee") input[type="checkbox"]')
await waitForFile(dumpFile, (t) => /## Erledigt[\s\S]*- \[x\] Zweite Idee/.test(t))
const doneText = readFileSync(dumpFile, 'utf8')
check(doneText.includes('## Erledigt') && /## Erledigt[\s\S]*- \[x\] Zweite Idee/.test(doneText), 'Abgehakter Eintrag unter „Erledigt“')
await win.keyboard.press('Control+Z')
await win.waitForFunction(() => document.querySelectorAll('.note-view.active .tiptap h2').length === 0)
check((await win.locator('.note-view.active .tiptap h2').count()) === 0, 'Ctrl+Z macht das Verschieben in einem Schritt rückgängig')
await win.screenshot({ path: join(shots, '7b-dump-liste.png') })

// ---------- 10. Claude-Server (MCP) ----------
{
  const bundle = join(root, 'out', 'mcp', 'hushmark-mcp.mjs')
  const nodeEnv = { ...process.env }
  delete nodeEnv.ELECTRON_RUN_AS_NODE
  try {
    const r = await runSmoke({ command: process.execPath, args: [bundle], env: nodeEnv, vault })
    check(r.tools.length === 6, 'MCP: runs under Node')
  } catch (err) {
    check(false, `MCP: runs under Node (${err.message})`)
  }

  // The dump list tab must be clean: wait until the undo from the step above has been saved (no "Erledigt" section left).
  await waitForFile(dumpFile, (t) => !t.includes('## Erledigt'))
  await sleep(500) // tabs have no dirty marker in the DOM to poll, so a short settle time stays
  check((await win.locator('.tab.active .tab-title').innerText()).trim() === 'Dump', 'MCP: dump list is the active tab')
  const electronExe = join(root, 'node_modules', 'electron', 'dist', 'electron.exe')
  let res = null
  try {
    res = await callTool(
      { command: electronExe, args: [bundle], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, vault },
      'append_to_dump_list',
      { text: 'Von Claude', list: 'Projekte/Projekt Ä/Dump.md' }
    )
  } catch (err) {
    console.log(`MCP call failed: ${err.message}`)
  }
  check(res?.toolNames?.length === 6 && !res?.isError, 'MCP: six tools')
  const mcpText = await waitForFile(dumpFile, (t) => t.includes('Von Claude'))
  check(mcpText.includes('Von Claude'), 'MCP: entry in file')
  let shown = false
  for (let i = 0; i <= 50 && !shown; i++) {
    shown = (await win.locator('.note-view.active .tiptap').innerText()).includes('Von Claude')
    if (!shown) await sleep(100)
  }
  check(shown, 'MCP: open tab shows the entry')
  // Late watcher events must not raise the toast either: poll for about 1 s.
  let conflictToast = false
  for (let i = 0; i < 10 && !conflictToast; i++) {
    conflictToast = (await win.locator('.toast', { hasText: 'ausserhalb geändert' }).count()) > 0
    await sleep(100)
  }
  check(!conflictToast, 'MCP: no conflict toast')
}

// ---------- 9b. Befehlspalette ----------
{
  const tabsBefore = await win.locator('.tab').count()
  await openPalette(win, 'neue notiz')
  await win.waitForSelector('.palette-row.focus')
  await win.keyboard.press('Enter')
  await waitForNewNote(win, tabsBefore)
}
await typeTitleAndEnterEditor(win, 'Palette')
await win.keyboard.type('Ein fettes Wort')
await waitForEditorText(win, 'Ein fettes Wort')
for (let i = 0; i < 4; i++) await win.keyboard.press('Shift+ArrowLeft')
await win.waitForFunction(() => document.getSelection()?.toString() === 'Wort')

await openPalette(win, 'fett')
await win.waitForSelector('.palette-row.focus')
check((await win.locator('.palette-row.focus .palette-title').innerText()).trim() === 'Fett', 'Palette: „fett“ fokussiert den Befehl Fett')
await win.screenshot({ path: join(shots, '8-palette.png') })
await win.keyboard.press('Enter')
await win.waitForSelector('.overlay', { state: 'detached' })
const palText = await waitForFile(() => findMd('Palette.md'), (t) => t.includes('**Wort**'))
check(palText.includes('Ein fettes **Wort**'), 'Palette: Fett wirkt auf die Auswahl und wird gespeichert')
check((await win.locator('.overlay').count()) === 0, 'Palette schliesst nach Enter')

// Esc ändert nichts (negative Prüfung, daher feste Wartezeit wie bei 7g)
const palFile = findMd('Palette.md')
const palBefore = readFileSync(palFile, 'utf8')
const palMtime = statSync(palFile).mtimeMs
await openPalette(win, 'kursiv')
await win.keyboard.press('Escape')
await win.waitForSelector('.overlay', { state: 'detached' })
await sleep(900)
check(readFileSync(palFile, 'utf8') === palBefore && statSync(palFile).mtimeMs === palMtime, 'Palette: Esc lässt Datei und Änderungszeit unverändert')
check(await win.evaluate(() => document.activeElement?.closest('.tiptap') !== null), 'Palette: Fokus zurück im Editor nach Esc')

// Zuletzt benutzt
await openPalette(win)
await win.waitForSelector('.palette-row')
check((await win.locator('.palette-row .palette-title').first().innerText()).trim() === 'Fett', 'Palette: leere Eingabe zeigt zuletzt benutzten Befehl zuerst')
await win.keyboard.press('Escape')
await win.waitForSelector('.overlay', { state: 'detached' })
let recent0
for (let i = 0; i < 50; i++) {
  recent0 = readConfig().ui?.recent?.[0]
  if (recent0 === 'format.bold') break
  await sleep(100)
}
check(recent0 === 'format.bold', `ui.recent in der Konfiguration (${recent0})`)

// Umschalten
await openPalette(win)
await win.waitForSelector('.palette')
await win.keyboard.press('Control+Shift+P')
await win.waitForSelector('.palette', { state: 'detached' })
check((await win.locator('.palette').count()) === 0, 'Ctrl+Shift+P zweimal schliesst die Palette wieder')

// ---------- 9c. Slash-Befehle ----------
// Negative Prüfungen: erst warten, bis das getippte Zeichen im Editor sichtbar ist, dann kurz einpendeln lassen.
const editorHas = (s) => waitForEditorText(win, s)
{
  const tabsBefore = await win.locator('.tab').count()
  await openPalette(win, 'neue notiz')
  await win.waitForSelector('.palette-row.focus')
  await win.keyboard.press('Enter')
  await waitForNewNote(win, tabsBefore)
}
await typeTitleAndEnterEditor(win, 'Slash')
await win.keyboard.type('Datum 1/')
await editorHas('Datum 1/')
await sleep(150)
check((await win.locator('.slash-menu').count()) === 0, 'Slash: kein Menü bei 1/2')
await win.keyboard.type('2 und https:/')
await win.keyboard.type('/')
await editorHas('https://')
await sleep(150)
check((await win.locator('.slash-menu').count()) === 0, 'Slash: kein Menü bei https://')
await win.keyboard.type('x.ch/a')
await win.keyboard.press('Enter')

await win.keyboard.type('/x')
await win.waitForSelector('.slash-menu')
await win.keyboard.press('Escape')
check((await win.locator('.slash-menu').count()) === 0, 'Slash: Esc schliesst das Menü')
await win.keyboard.type('y')
await editorHas('/xy')
await sleep(150)
check((await win.locator('.slash-menu').count()) === 0, 'Slash: Esc lässt /xy stehen, kein neues Menü')
await win.keyboard.press('Enter')

await win.keyboard.type('/ta')
await win.waitForSelector('.slash-menu .palette-row.focus')
check((await win.locator('.slash-menu .palette-row.focus .palette-title').innerText()).trim() === 'Tabelle', 'Slash: „/ta“ fokussiert Tabelle')
await win.screenshot({ path: join(shots, '9-slash.png') })
await win.keyboard.press('Enter')
const slashText = await waitForFile(() => findMd('Slash.md'), (t) => t.includes('| --- | --- | --- |'))
check(slashText.includes('Datum 1/2 und https://x.ch/a'), 'Slash: 1/2 und URL bleiben als Text gespeichert')
check(slashText.includes('/xy'), 'Slash: /xy bleibt gespeichert')
check(slashText.includes('| --- | --- | --- |') && !slashText.includes('/ta'), 'Slash: Tabelle eingefügt, /ta entfernt')

// ---------- 9d. Zuletzt geöffnet und Favoriten ----------
for (const [title, body] of [['Verlauf A', 'Text A'], ['Verlauf B', 'Text B']]) {
  await createNote(win, title, body)
  await waitForFile(() => findMd(`${title}.md`), (t) => t.includes(body))
  await win.waitForSelector(`.tree-row:has-text("${title}")`)
}

// Ctrl+P with empty query: recent notes, the one before the active note focused
await win.waitForSelector('.overlay', { state: 'detached' })
await win.keyboard.press('Control+P')
await win.waitForSelector('.overlay .search-hit')
check((await win.locator('.search-section').first().innerText()).trim() === 'Zuletzt geöffnet', 'Ctrl+P leer: erste Gruppe heisst „Zuletzt geöffnet“')
check((await win.locator('.search-hit.focus .hit-title').innerText()).trim() === 'Verlauf A', 'Ctrl+P leer: fokussiert ist die vorherige Notiz (Verlauf A)')
await win.screenshot({ path: join(shots, '10-zuletzt.png') })
await win.keyboard.press('Enter')
await win.waitForSelector('.overlay', { state: 'detached' })
await win.waitForSelector('.tab.active .tab-title:text-is("Verlauf A")')
check((await win.locator('.tab.active .tab-title').innerText()).trim() === 'Verlauf A', 'Ctrl+P Enter öffnet Verlauf A')

await win.keyboard.press('Control+P')
await win.waitForSelector('.overlay .search-hit')
await win.keyboard.press('Enter')
await win.waitForSelector('.overlay', { state: 'detached' })
await win.waitForSelector('.tab.active .tab-title:text-is("Verlauf B")')
check((await win.locator('.tab.active .tab-title').innerText()).trim() === 'Verlauf B', 'Ctrl+P Enter wechselt zurück zu Verlauf B')

// Favorite via palette; saving nothing in the note (negative check, fixed wait as in 9b)
const favFile = findMd('Verlauf B.md')
const favText = readFileSync(favFile, 'utf8')
const favMtime = statSync(favFile).mtimeMs
const favId = favText.match(/^id:\s*["']?([A-Za-z0-9_-]+)/m)?.[1]
await openPalette(win, 'favorit')
await win.waitForSelector('.palette-row.focus')
check((await win.locator('.palette-row.focus .palette-title').innerText()).trim() === 'Zu Favoriten hinzufügen', 'Palette: „favorit“ fokussiert „Zu Favoriten hinzufügen“')
await win.keyboard.press('Enter')
await win.waitForSelector('.overlay', { state: 'detached' })
await win.waitForSelector('#favorites .fav-row:has-text("Verlauf B")')
check((await win.locator('#favorites .fav-row:has-text("Verlauf B")').count()) === 1, 'Favoriten-Block zeigt Verlauf B')
await win.screenshot({ path: join(shots, '10b-favoriten.png') })
await sleep(900)
check(readFileSync(favFile, 'utf8') === favText && statSync(favFile).mtimeMs === favMtime, 'Favorit setzen lässt Datei und Änderungszeit unverändert')
let favCfg
for (let i = 0; i < 50; i++) {
  favCfg = readConfig().ui?.favorites?.[0]?.id
  if (favCfg && favCfg === favId) break
  await sleep(100)
}
check(!!favId && favCfg === favId, `ui.favorites enthält die Notiz-ID (${favCfg})`)

await win.click('.tree-row:has-text("Verlauf B")', { button: 'right' })
await win.waitForSelector('.menu-item')
check((await win.locator('.menu-item:has-text("Aus Favoriten entfernen")').count()) === 1, 'Explorer-Menü bietet „Aus Favoriten entfernen“')
await win.keyboard.press('Escape')

// Rename keeps the favorite, shows the new name
await win.click('.tree-row:has-text("Verlauf B")', { button: 'right' })
await win.click('.menu-item:has-text("Umbenennen")')
await waitForFocus(win, '.dialog input')
await win.keyboard.press('Control+A')
await win.keyboard.type('Verlauf B2')
await win.keyboard.press('Enter')
let favLabel = ''
for (let i = 0; i < 50; i++) {
  favLabel = ((await win.locator('#favorites .fav-row .label').first().innerText().catch(() => '')) || '').trim()
  if (favLabel === 'Verlauf B2') break
  await sleep(100)
}
check(favLabel === 'Verlauf B2', `Favorit zeigt nach Umbenennen den neuen Namen (${favLabel})`)

// Delete hides the block but keeps the id in the config
await win.click('.tree-row:has-text("Verlauf B2")', { button: 'right' })
await win.click('.menu-item:has-text("Löschen")')
await win.waitForSelector('.dialog')
await win.click('.dialog .btn-danger')
for (let i = 0; i < 50 && findMd('Verlauf B2.md'); i++) await sleep(100)
check(!findMd('Verlauf B2.md'), 'Favorisierte Notiz gelöscht (Papierkorb)')
let favHidden = false
for (let i = 0; i < 50; i++) {
  favHidden = await win.locator('#favorites').isHidden()
  if (favHidden) break
  await sleep(100)
}
check(favHidden, 'Favoriten-Block verschwindet, wenn die Notiz gelöscht ist')
check((readConfig().ui?.favorites ?? []).some((f) => f.id === favId), 'ui.favorites behält die ID nach dem Löschen')

// ---------- 9e. Fokus-Modus (L1) ----------
await createNote(win, 'Fokus')
await win.keyboard.type('Erster Absatz')
await win.keyboard.press('Enter')
await win.keyboard.type('Zweiter Absatz')
await win.keyboard.press('Enter')
await win.keyboard.type('- Punkt eins')
await win.keyboard.press('Enter')
await win.keyboard.type('Punkt zwei')
await waitForFile(() => findMd('Fokus.md'), (t) => t.includes('Punkt zwei'))
const focusFile = findMd('Fokus.md')
const focusBefore = readFileSync(focusFile, 'utf8')
const focusMtime = statSync(focusFile).mtimeMs

await win.keyboard.press('Control+Shift+D')
await win.waitForSelector('#app.focus-mode.focus-dim')
check(
  (await win.locator('#sidebar').isHidden()) &&
    (await win.locator('#tabbar').isHidden()) &&
    (await win.locator('#ribbon').isHidden()) &&
    (await win.locator('#focus-exit').isVisible()),
  'Fokus-Modus versteckt Seitenleiste, Tabs und Leiste und zeigt Beenden-Button'
)
await win.waitForFunction(() => {
  const active = document.querySelector('.note-view.active .tiptap li.focus-active')
  const firstP = document.querySelector('.note-view.active .tiptap > p')
  const firstLi = document.querySelector('.note-view.active .tiptap > ul > li:first-child')
  return (
    active?.textContent?.includes('Punkt zwei') &&
    parseFloat(getComputedStyle(active).opacity) > 0.95 &&
    parseFloat(getComputedStyle(firstP).opacity) < 0.45 &&
    parseFloat(getComputedStyle(firstLi).opacity) < 0.45
  )
})
check(true, 'Fokus-Modus: aktueller Listenpunkt hell, übrige Blöcke und Listenpunkte gedimmt')

// Caret auf Zweiter Absatz bewegen
await win.keyboard.press('ArrowUp')
await win.keyboard.press('ArrowUp')
await win.waitForFunction(() => {
  const active = document.querySelector('.note-view.active .tiptap p.focus-active')
  const firstP = document.querySelector('.note-view.active .tiptap > p')
  return (
    active?.textContent?.includes('Zweiter Absatz') &&
    parseFloat(getComputedStyle(active).opacity) > 0.95 &&
    parseFloat(getComputedStyle(firstP).opacity) < 0.45
  )
})
await win.screenshot({ path: join(shots, '11-fokus.png') })
await sleep(900) // negative check: focus mode and caret movement never save the note
check(
  readFileSync(focusFile, 'utf8') === focusBefore && statSync(focusFile).mtimeMs === focusMtime,
  'Fokus-Modus ändert Datei und Änderungszeit nicht'
)

// Absatz-Fokus über die Palette ausschalten (Chrome bleibt versteckt, alle Absätze hell)
await openPalette(win, 'absatz')
await win.waitForSelector('.palette-row.focus')
check((await win.locator('.palette-row.focus .palette-title').innerText()).trim() === 'Absatz-Fokus: an', 'Palette bietet „Absatz-Fokus: an“ im Fokus-Modus')
await win.keyboard.press('Enter')
await win.waitForSelector('.overlay', { state: 'detached' })
await win.waitForSelector('#app.focus-mode:not(.focus-dim)')
await win.waitForFunction(() => {
  const firstP = document.querySelector('.note-view.active .tiptap > p')
  return parseFloat(getComputedStyle(firstP).opacity) > 0.95
})
check(await win.locator('#sidebar').isHidden(), 'Absatz-Fokus aus: Seitenleiste bleibt im Fokus-Modus versteckt')

let focusCfg
await waitFor(() => {
  focusCfg = readConfig().ui
  return focusCfg?.focusMode === true && focusCfg?.focusDim === false
})
check(
  focusCfg?.focusMode === true && focusCfg?.focusDim === false && (focusCfg?.sidebarWidth ?? 0) >= 180,
  `Fokus-Zustand in der Konfiguration gespeichert, sidebarWidth bleibt erhalten (${focusCfg?.sidebarWidth})`
)

// Beenden per Button, Wiedereinstieg über Ribbon-Button, Beenden per Ctrl+Shift+D
await win.click('#focus-exit')
await win.waitForSelector('#app:not(.focus-mode)')
check(
  (await win.locator('#sidebar').isVisible()) && (await win.locator('#focus-exit').isHidden()),
  'Klick auf „Fokus beenden“ zeigt Seitenleiste wieder'
)
check(
  await win.evaluate(() => !!document.activeElement?.closest('.note-view.active .tiptap')),
  'Fokus bleibt nach Verlassen des Fokus-Modus im Editor'
)
await win.click('#ribbon .focus-toggle')
await win.waitForSelector('#app.focus-mode')
await win.keyboard.press('Control+Shift+D')
await win.waitForSelector('#app:not(.focus-mode)')
check(await win.locator('#sidebar').isVisible(), 'Ribbon-Button und Ctrl+Shift+D schalten Fokus-Modus um')

// ---------- 9f. Dunkelmodus ----------
check(readConfig().ui?.theme === 'system', `Standard-Design in der Konfiguration ist system (${readConfig().ui?.theme})`)

await createNote(win, 'Dunkelmodus')
const darkNoteMd = [
  '## Überblick',
  '',
  'Ein **wichtiger** Satz mit ==Markierung== und Formel $E = mc^2$.',
  '',
  '> [!NOTE] Hinweis',
  '> Ruhige Kontraste im Dunkelmodus.',
  '',
  '```python',
  'def hallo(name: str) -> str:',
  '    return f"Hallo {name}"',
  '```'
].join('\n')
await win.evaluate((text) => {
  const dt = new DataTransfer()
  dt.setData('text/plain', text)
  const target = document.querySelector('.note-view.active .tiptap')
  target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
}, darkNoteMd)
await waitForFile(() => findMd('Dunkelmodus.md'), (t) => t.includes('def hallo'))
const darkFile = findMd('Dunkelmodus.md')
const darkBefore = readFileSync(darkFile, 'utf8')
const darkMtime = statSync(darkFile).mtimeMs

await openPalette(win, 'Design: Dunkel')
await win.waitForSelector('.palette-row.focus')
check(
  (await win.locator('.palette-row.focus .palette-title').innerText()).trim() === 'Design: Dunkel',
  'Palette: „Design: Dunkel“ fokussiert'
)
await win.keyboard.press('Enter')
await win.waitForSelector('.overlay', { state: 'detached' })
await win.waitForFunction(() => getComputedStyle(document.body).backgroundColor === 'rgb(24, 26, 31)')
await waitFor(() => readConfig().ui?.theme === 'dark')
const darkBg = await win.evaluate(() => getComputedStyle(document.body).backgroundColor)
check(darkBg === 'rgb(24, 26, 31)' && readConfig().ui?.theme === 'dark', `Dunkelmodus aktiv (${darkBg}) und ui.theme=dark gespeichert`)
await win.screenshot({ path: join(shots, '12-dark.png') })

await sleep(900) // negative check: switching themes never modifies or saves note files
check(
  readFileSync(darkFile, 'utf8') === darkBefore && statSync(darkFile).mtimeMs === darkMtime,
  'Dunkelmodus lässt Datei und Änderungszeit unverändert'
)

// Erfassen-Fenster folgt dem Dunkelmodus sofort
await trigger(app)
await cap.waitForFunction(() => document.activeElement?.id === 'capture-input')
await cap.waitForFunction(() => getComputedStyle(document.body).backgroundColor === 'rgb(24, 26, 31)')
const capDarkBg = await cap.evaluate(() => getComputedStyle(document.body).backgroundColor)
check(capDarkBg === 'rgb(24, 26, 31)', `Erfassen-Fenster übernimmt Dunkelmodus (${capDarkBg})`)
await cap.screenshot({ path: join(shots, '12b-dark-capture.png') })
await cap.keyboard.press('Escape')
await waitFor(async () => (await isVisible(app, 'capture.html')) === false)

// Wechsel zurück auf Hell über die Palette
await openPalette(win, 'Design: Hell')
await win.waitForSelector('.palette-row.focus')
await win.keyboard.press('Enter')
await win.waitForSelector('.overlay', { state: 'detached' })
await win.waitForFunction(() => getComputedStyle(document.body).backgroundColor === 'rgb(255, 255, 255)')
await waitFor(() => readConfig().ui?.theme === 'light')
const lightBg = await win.evaluate(() => getComputedStyle(document.body).backgroundColor)
check(lightBg === 'rgb(255, 255, 255)' && readConfig().ui?.theme === 'light', `Wechsel auf Hell stellt ${lightBg} und ui.theme=light her`)

// Footer-Menü zeigt aktiven Eintrag und stellt System wieder her
await win.click('#vault-btn')
await win.waitForSelector('.menu-item:has-text("System")')
check(
  (await win.locator('.menu-item:has-text("Hell") .menu-hint').innerText()).trim() === 'aktiv',
  'Footer-Menü markiert das aktive Design (Hell)'
)
await win.click('.menu-item:has-text("System")')
await waitFor(() => readConfig().ui?.theme === 'system')
check(readConfig().ui?.theme === 'system', 'Footer-Menü stellt Design: System wieder her')

// ---------- 9g. Rückverweise ----------
await createNote(win, 'Rückverweis-Ziel', 'Zielinhalt für Rückverweise.')
await waitForFile(() => findMd('Rückverweis-Ziel.md'), (t) => t.includes('Zielinhalt für Rückverweise.'))
await win.waitForSelector('.tree-row:has-text("Rückverweis-Ziel")')
{
  const tabsBeforeClose = await win.locator('.tab').count()
  await win.keyboard.press('Control+W')
  await win.waitForFunction((n) => document.querySelectorAll('.tab').length < n, tabsBeforeClose)
}

await createNote(win, 'Rückverweis-Quelle', 'Besprochen in ')
await win.keyboard.press('Control+K')
await waitForFocus(win, '.lp-search')
await win.keyboard.type('Rückverweis-Ziel')
await win.waitForSelector('.lp-row.focus:has-text("Rückverweis-Ziel")')
await win.keyboard.press('Enter')
await win.waitForSelector('.overlay', { state: 'detached' })
await win.keyboard.type(' für das Q4-Meeting.')
await waitForFile(
  () => findMd('Rückverweis-Quelle.md'),
  (t) => t.includes('[Rückverweis-Ziel](Rückverweis-Ziel.md)') && t.includes('Q4-Meeting')
)
await win.waitForSelector('.tree-row:has-text("Rückverweis-Quelle")')
{
  // Quelle-Tab schliessen, damit Klick auf den Rückverweis im selben Tab navigiert (ein Tab pro Notiz)
  const tabsBeforeClose = await win.locator('.tab').count()
  await win.keyboard.press('Control+W')
  await win.waitForFunction((n) => document.querySelectorAll('.tab').length < n, tabsBeforeClose)
}

await win.click('.tree-row:has-text("Rückverweis-Ziel")')
await win.waitForSelector('.tab.active .tab-title:text-is("Rückverweis-Ziel")')
await win.waitForSelector('.note-view.active .note-backlinks:not([hidden])')
const blTargetFile = findMd('Rückverweis-Ziel.md')
const blTargetBefore = readFileSync(blTargetFile, 'utf8')
const blTargetMtime = statSync(blTargetFile).mtimeMs
check(
  (await win.locator('.note-view.active .bl-toggle').getAttribute('aria-expanded')) === 'false' &&
    (await win.locator('.note-view.active .bl-list').isHidden()) &&
    (await win.locator('.note-view.active .bl-toggle .bl-label').innerText()).trim() === 'Verlinkt von 1 Notiz',
  'Rückverweise: standardmässig eingeklappt mit „Verlinkt von 1 Notiz“'
)

// Aufklappen, Eintrag + Kontext prüfen, Screenshot + negative Round-Trip-Prüfung
await win.click('.note-view.active .bl-toggle')
await win.waitForSelector('.note-view.active .bl-list:not([hidden]) .bl-row')
const blTitle = (await win.locator('.note-view.active .bl-row .bl-title').first().innerText()).trim()
const blSnippet = (await win.locator('.note-view.active .bl-row .bl-snippet').first().innerText()).trim()
check(
  blTitle === 'Rückverweis-Quelle' && blSnippet.includes('Besprochen in Rückverweis-Ziel für das Q4-Meeting.'),
  `Rückverweise: aufgeklappte Liste zeigt Titel und Kontext („${blSnippet}“)`
)
await win.screenshot({ path: join(shots, '13-backlinks.png') })
await sleep(900)
check(
  readFileSync(blTargetFile, 'utf8') === blTargetBefore && statSync(blTargetFile).mtimeMs === blTargetMtime,
  'Rückverweise: Anzeigen und Aufklappen lässt Zieldatei unverändert'
)

// Fokus-Modus blendet Footer aus; Befehlspalette zeigt Rückverweise trotzdem; Beenden stellt Zustand wieder her
await win.keyboard.press('Control+Shift+D')
await win.waitForSelector('#app.focus-mode')
check(await win.locator('.note-view.active .note-backlinks').isHidden(), 'Rückverweise: Footer im Fokus-Modus ausgeblendet')
await openPalette(win, 'rückverweise')
await win.waitForSelector('.palette-row.focus')
check(
  (await win.locator('.palette-row.focus .palette-title').innerText()).trim() === 'Rückverweise …',
  'Palette bietet „Rückverweise …“ im Fokus-Modus'
)
await win.keyboard.press('Enter')
await win.waitForSelector('.palette-row.focus .palette-title:text-is("Rückverweis-Quelle")')
check(
  (await win.locator('.palette-row.focus .palette-detail').innerText()).includes('Besprochen in Rückverweis-Ziel'),
  'Palette-Auswahl zeigt Rückverweis mit Kontext'
)
await win.keyboard.press('Escape')
await win.waitForSelector('.overlay', { state: 'detached' })
await win.keyboard.press('Control+Shift+D')
await win.waitForSelector('#app:not(.focus-mode)')
check(
  (await win.locator('.note-view.active .note-backlinks').isVisible()) &&
    (await win.locator('.note-view.active .bl-toggle').getAttribute('aria-expanded')) === 'true',
  'Rückverweise: Footer nach Fokus-Modus wieder sichtbar und aufgeklappt'
)

// Klick öffnet im selben Tab (Alt+← zurück), Ctrl+Klick öffnet im neuen Tab
const tabsBeforeBlClick = await win.locator('.tab').count()
await win.click('.note-view.active .bl-row:has-text("Rückverweis-Quelle")')
await win.waitForSelector('.tab.active .tab-title:text-is("Rückverweis-Quelle")')
check(
  (await win.locator('.tab').count()) === tabsBeforeBlClick,
  'Rückverweise: Klick öffnet verlinkende Notiz im selben Tab'
)
await win.keyboard.press('Alt+ArrowLeft')
await win.waitForSelector('.tab.active .tab-title:text-is("Rückverweis-Ziel")')
await win.waitForSelector('.note-view.active .note-backlinks:not([hidden])')
check(
  (await win.locator('.tab.active .tab-title').innerText()).trim() === 'Rückverweis-Ziel',
  'Rückverweise: Alt+← kehrt zur Zielnotiz zurück'
)
await win.click('.note-view.active .bl-toggle')
await win.waitForSelector('.note-view.active .bl-list:not([hidden]) .bl-row')
await win.click('.note-view.active .bl-row:has-text("Rückverweis-Quelle")', { modifiers: ['Control'] })
await win.waitForSelector('.tab.active .tab-title:text-is("Rückverweis-Quelle")')
check(
  (await win.locator('.tab').count()) === tabsBeforeBlClick + 1,
  'Rückverweise: Ctrl+Klick öffnet verlinkende Notiz in einem neuen Tab'
)

// Link in Rückverweis-Quelle entfernen -> Footer auf Rückverweis-Ziel verschwindet
await win.click('.note-view.active .tiptap')
await win.keyboard.press('Control+A')
await win.keyboard.type('Ohne Verweis.')
await waitForFile(
  () => findMd('Rückverweis-Quelle.md'),
  (t) => t.includes('Ohne Verweis.') && !t.includes('Rückverweis-Ziel.md')
)
await win.click('.tab:has-text("Rückverweis-Ziel")')
await win.waitForSelector('.tab.active .tab-title:text-is("Rückverweis-Ziel")')
const blHiddenAfterRemove = await waitFor(() => win.locator('.note-view.active .note-backlinks').isHidden())
check(blHiddenAfterRemove, 'Rückverweise: Footer verschwindet, sobald kein Link mehr auf die Notiz zeigt')

// ---------- 9h. Export (HTML & PDF) ----------
await createNote(win, 'Export: Test?')
await waitFor(() => findMd('Export Test.md'))
const exportBodyMd = [
  'Text mit ==Markiert==, $E=mc^2$ und Referenz[^1].',
  '',
  '$$',
  '\\int_0^1 x^2\\,dx',
  '$$',
  '',
  '> [!TIP]',
  '> Hinweis im Export.',
  '',
  '```python',
  'def hallo():',
  '    return 1',
  '```',
  '',
  '- [x] Aufgabe erledigt',
  '',
  '<script>alert(1)</script>',
  '',
  '[^1]: Fussnotentext',
  '',
  'Absatz für Bild und Text.'
].join('\n')
await win.evaluate((text) => {
  const dt = new DataTransfer()
  dt.setData('text/plain', text)
  const target = document.querySelector('.note-view.active .tiptap')
  target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
}, exportBodyMd)
await waitForFile(() => findMd('Export Test.md'), (t) => t.includes('Absatz für Bild und Text.'))

await win.evaluate(async (b64) => {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
  const dt = new DataTransfer()
  dt.items.add(new File([bytes], 'export-pic.png', { type: 'image/png' }))
  const target = document.querySelector('.note-view.active .tiptap')
  target.focus()
  target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
}, iconB64)
await waitForFile(() => findMd('Export Test.md'), (t) => /!\[\]\(_assets\/[\w-]+\.png\)/.test(t))
await win.waitForFunction(() => {
  const img = document.querySelector('.note-view.active .tiptap img:not(.ProseMirror-separator)')
  return !!img && img.complete && img.naturalWidth > 0
})

// Ungespeicherten Text direkt vor dem HTML-Export tippen (muss vor Ablauf des 500-ms-Timers geflusht werden)
const htmlOut = join(testDir, 'Export Test.html')
await app.evaluate(({ app }, target) => {
  globalThis.__lastSaveDialogOpts = null
  app.emit('hushmark-test-save-dialog', (opts) => {
    globalThis.__lastSaveDialogOpts = opts
    return { canceled: false, filePath: target }
  })
}, htmlOut)
await win.keyboard.press('Control+End')
await win.keyboard.type(' UNSAVED-FLUSH')
await waitForEditorText(win, 'UNSAVED-FLUSH')
await openPalette(win, 'HTML exportieren')
await win.waitForSelector('.palette-row.focus')
check(
  (await win.locator('.palette-row.focus .palette-title').innerText()).trim() === 'Als HTML exportieren …',
  'Palette: „HTML exportieren“ fokussiert „Als HTML exportieren …“'
)
await win.keyboard.press('Enter')
await win.waitForSelector('.overlay', { state: 'detached' })
const htmlCreated = await waitFor(() => existsSync(htmlOut), 10000)
const saveOptsHtml = await app.evaluate(() => globalThis.__lastSaveDialogOpts)
check(
  htmlCreated &&
    saveOptsHtml?.defaultPath?.endsWith('Export Test.html') &&
    saveOptsHtml?.filters?.[0]?.extensions?.includes('html'),
  `HTML-Export: Speichern-Dialog (Default ${saveOptsHtml?.defaultPath}) und Datei erstellt`
)
const exportedHtml = htmlCreated ? readFileSync(htmlOut, 'utf8') : ''
check(
  exportedHtml.startsWith('<!doctype html>') &&
    exportedHtml.includes('UNSAVED-FLUSH') &&
    exportedHtml.includes('class="katex"') &&
    exportedHtml.includes('data:font/woff2;base64,') &&
    exportedHtml.includes('data:image/png;base64,') &&
    exportedHtml.includes('>Tipp<') &&
    exportedHtml.includes('<mark>Markiert</mark>') &&
    exportedHtml.includes('hljs-') &&
    exportedHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;') &&
    !exportedHtml.includes('vault://') &&
    !exportedHtml.includes('url(fonts/') &&
    !exportedHtml.includes('<script>'),
  'HTML-Export: enthält ungespeicherten Text, KaTeX-Schriften, eingebettetes PNG, Tipp-Callout, Highlight, Code-Farben und sicheres HTML'
)

// Nach abgeschlossenem Flush-Save darf der PDF-Export über das Explorer-Menü die .md-Datei nicht mehr berühren
await waitForFile(() => findMd('Export Test.md'), (t) => t.includes('UNSAVED-FLUSH'))
await sleep(300)
const expFile = findMd('Export Test.md')
const expBefore = readFileSync(expFile, 'utf8')
const expMtime = statSync(expFile).mtimeMs
const pdfOut = join(testDir, 'Export Test.pdf')
await app.evaluate(({ app }, target) => {
  globalThis.__lastSaveDialogOpts = null
  app.emit('hushmark-test-save-dialog', (opts) => {
    globalThis.__lastSaveDialogOpts = opts
    return { canceled: false, filePath: target }
  })
}, pdfOut)
await win.click('.tree-row:has-text("Export Test")', { button: 'right' })
await win.waitForSelector('.menu-item:has-text("Als PDF exportieren")')
await win.click('.menu-item:has-text("Als PDF exportieren")')
const pdfCreated = await waitFor(() => existsSync(pdfOut), 15000)
const saveOptsPdf = await app.evaluate(() => globalThis.__lastSaveDialogOpts)
const pdfBuf = pdfCreated ? readFileSync(pdfOut) : Buffer.alloc(0)
const pdfLatin1 = pdfBuf.toString('latin1')
check(
  pdfCreated &&
    saveOptsPdf?.defaultPath?.endsWith('Export Test.pdf') &&
    saveOptsPdf?.filters?.[0]?.extensions?.includes('pdf') &&
    pdfBuf.length > 5000 &&
    pdfBuf.subarray(0, 5).toString('ascii') === '%PDF-' &&
    pdfLatin1.trimEnd().endsWith('%%EOF') &&
    pdfBuf.includes('KaTeX'),
  `PDF-Export: gültiges PDF mit KaTeX-Schrift (${pdfBuf.length} Bytes)`
)
await sleep(900)
check(
  readFileSync(expFile, 'utf8') === expBefore && statSync(expFile).mtimeMs === expMtime,
  'PDF-Export lässt Notizdatei und Änderungszeit unverändert'
)

// Abbrechen im Speichern-Dialog erzeugt keine Datei und keine Fehlermeldung
const canceledOut = join(testDir, 'ShouldNotExist.html')
await app.evaluate(({ app }) => {
  globalThis.__lastSaveDialogOpts = null
  app.emit('hushmark-test-save-dialog', (opts) => {
    globalThis.__lastSaveDialogOpts = opts
    return { canceled: true, filePath: '' }
  })
})
await openPalette(win, 'HTML exportieren')
await win.waitForSelector('.palette-row.focus')
await win.keyboard.press('Enter')
await win.waitForSelector('.overlay', { state: 'detached' })
await sleep(500)
const cancelOpts = await app.evaluate(() => globalThis.__lastSaveDialogOpts)
check(
  cancelOpts !== null && !existsSync(canceledOut) && (await win.locator('.toast.error').count()) === 0,
  'Export-Abbruch: keine Datei und kein Fehler-Toast'
)
await app.evaluate(({ app }) => app.emit('hushmark-test-save-dialog', null))

// ---------- 9i. Focus mode typewriter scrolling ----------
await createNote(win, 'Schreibmaschine')
const twLines = Array.from({ length: 60 }, (_, i) => `Absatz Nummer ${i + 1} im langen Text.`).join('\n\n')
await win.evaluate((text) => {
  const dt = new DataTransfer()
  dt.setData('text/plain', text)
  const target = document.querySelector('.note-view.active .tiptap')
  target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
}, twLines)
await waitForFile(() => findMd('Schreibmaschine.md'), (t) => t.includes('Absatz Nummer 60'))

await win.keyboard.press('Control+Shift+D')
await win.waitForSelector('#app.focus-mode')
await openPalette(win, 'schreibmaschine')
await win.waitForSelector('.palette-row.focus')
check(
  (await win.locator('.palette-row.focus .palette-title').innerText()).trim() === 'Schreibmaschinen-Modus: aus',
  'Palette bietet „Schreibmaschinen-Modus: aus“ im Fokus-Modus'
)
await win.keyboard.press('Enter')
await win.waitForSelector('.overlay', { state: 'detached' })
await win.waitForSelector('#app.focus-mode.focus-typewriter')

// Am Ende der 60-Zeilen-Notiz tippen -> Caret landet in der vertikalen Mitte von .note-view
await win.keyboard.press('Control+End')
await win.keyboard.type(' Ende')
await waitForFile(() => findMd('Schreibmaschine.md'), (t) => t.includes('Absatz Nummer 60 im langen Text. Ende'))
const caretCenterOffset = () =>
  win.evaluate(() => {
    const view = document.querySelector('.note-view.active')
    const sel = window.getSelection()
    if (!view || !sel || sel.rangeCount === 0) return null
    const range = sel.getRangeAt(0).cloneRange()
    range.collapse(true)
    const rect = range.getBoundingClientRect()
    const vRect = view.getBoundingClientRect()
    const caretMid = (rect.top + rect.bottom) / 2
    const viewMid = vRect.top + view.clientHeight / 2
    return {
      diff: Math.abs(caretMid - viewMid),
      caretMid,
      viewMid,
      scrollTop: view.scrollTop,
      clientHeight: view.clientHeight
    }
  })
const atEnd = await caretCenterOffset()
check(
  atEnd !== null && atEnd.scrollTop > 0 && atEnd.diff <= 40,
  `Schreibmaschinen-Modus: Caret am Ende vertikal zentriert (Abweichung ${atEnd?.diff.toFixed(1)} px, scrollTop ${atEnd?.scrollTop.toFixed(0)})`
)

// Datei-Zeitstempel vor reiner Tastaturnavigation festhalten
await sleep(300)
const twFile = findMd('Schreibmaschine.md')
const twBefore = readFileSync(twFile, 'utf8')
const twMtime = statSync(twFile).mtimeMs

for (let i = 0; i < 20; i++) await win.keyboard.press('ArrowUp')
await win.waitForFunction(() => {
  const view = document.querySelector('.note-view.active')
  const sel = window.getSelection()
  if (!view || !sel || sel.rangeCount === 0) return false
  const range = sel.getRangeAt(0).cloneRange()
  range.collapse(true)
  const rect = range.getBoundingClientRect()
  const vRect = view.getBoundingClientRect()
  const caretMid = (rect.top + rect.bottom) / 2
  const viewMid = vRect.top + view.clientHeight / 2
  return Math.abs(caretMid - viewMid) <= 5
})
const inMiddle = await caretCenterOffset()
check(
  inMiddle !== null && inMiddle.diff <= 40,
  `Schreibmaschinen-Modus: Caret nach ArrowUp in der Mitte vertikal zentriert (Abweichung ${inMiddle?.diff.toFixed(1)} px)`
)

// Mausklick auf einen Absatz oben im Viewport darf nicht springen
const scrollBeforeClick = await win.evaluate(() => document.querySelector('.note-view.active').scrollTop)
const clickTarget = await win.evaluate(() => {
  const view = document.querySelector('.note-view.active')
  const vRect = view.getBoundingClientRect()
  for (const p of view.querySelectorAll('.tiptap > p')) {
    const r = p.getBoundingClientRect()
    if (r.top > vRect.top + 60 && r.bottom < vRect.top + view.clientHeight * 0.35) {
      return { x: r.left + 20, y: (r.top + r.bottom) / 2 }
    }
  }
  return null
})
if (clickTarget) {
  await win.mouse.click(clickTarget.x, clickTarget.y)
  await sleep(150)
  const scrollAfterClick = await win.evaluate(() => document.querySelector('.note-view.active').scrollTop)
  check(
    Math.abs(scrollAfterClick - scrollBeforeClick) <= 2,
    `Schreibmaschinen-Modus: Mausklick springt nicht (vorher ${scrollBeforeClick.toFixed(0)}, nachher ${scrollAfterClick.toFixed(0)})`
  )
} else {
  check(false, 'Schreibmaschinen-Modus: kein sichtbarer Absatz zum Klicken gefunden')
}

await sleep(900)
check(
  readFileSync(twFile, 'utf8') === twBefore && statSync(twFile).mtimeMs === twMtime,
  'Schreibmaschinen-Modus: Tastaturnavigation und Klick ändern Datei und Änderungszeit nicht'
)

let twCfg
await waitFor(() => {
  twCfg = readConfig().ui
  return twCfg?.focusTypewriter === true
})
check(twCfg?.focusTypewriter === true, 'Schreibmaschinen-Modus in der Konfiguration gespeichert')

// Schreibmaschinen-Modus und Fokus-Modus sauber beenden
await openPalette(win, 'schreibmaschine')
await win.waitForSelector('.palette-row.focus')
check(
  (await win.locator('.palette-row.focus .palette-title').innerText()).trim() === 'Schreibmaschinen-Modus: an',
  'Palette zeigt „Schreibmaschinen-Modus: an“'
)
await win.keyboard.press('Enter')
await win.waitForSelector('.overlay', { state: 'detached' })
await win.waitForSelector('#app.focus-mode:not(.focus-typewriter)')
await win.keyboard.press('Control+Shift+D')
await win.waitForSelector('#app:not(.focus-mode)')

// ---------- 9j. Ordner-Export (HTML & PDF) ----------
const feDir = join(vault, 'OrdnerExport')
const feSub = join(feDir, 'Unter')
const feEmptySub = join(feDir, 'Leer')
const feEmptyRoot = join(vault, 'LeererOrdner')
mkdirSync(feSub, { recursive: true })
mkdirSync(feEmptySub, { recursive: true })
mkdirSync(feEmptyRoot, { recursive: true })
const feRootNote = join(feDir, 'Übersicht.md')
const feSubNote = join(feSub, 'Detail.md')
writeFileSync(
  feRootNote,
  [
    '---',
    'id: 01JFOLDEREXPORT0001',
    'title: Übersicht',
    'created: 2026-11-06T14:32:00+01:00',
    'updated: 2026-11-06T15:10:00+01:00',
    'schema: 1',
    '---',
    '',
    'Siehe [Detail](Unter/Detail.md) und [Aussen](../Export%20Test.md) sowie $a^2+b^2=c^2$ und Ref[^1].',
    '',
    '[^1]: Erste Fussnote',
    ''
  ].join('\n')
)
writeFileSync(
  feSubNote,
  [
    '---',
    'id: 01JFOLDEREXPORT0002',
    'title: Detail',
    'created: 2026-11-06T14:35:00+01:00',
    'updated: 2026-11-06T15:12:00+01:00',
    'schema: 1',
    '---',
    '',
    'Zurück zu [Übersicht](../Übersicht.md) mit eigener Ref[^1].',
    '',
    '[^1]: Zweite Fussnote',
    ''
  ].join('\n')
)
await win.waitForSelector('.tree-row:has-text("OrdnerExport")')
await win.waitForSelector('.tree-row:has-text("LeererOrdner")')

// Übersicht öffnen und ungespeicherten Text vor dem HTML-Ordner-Export tippen
await win.click('.tree-row:has-text("OrdnerExport")')
await win.waitForSelector('.tree-row:has-text("Übersicht")')
await win.click('.tree-row:has-text("Übersicht")')
await win.waitForSelector('.tab.active .tab-title:text-is("Übersicht")')
await win.click('.note-view.active .tiptap')
await win.keyboard.press('Control+End')
await win.keyboard.type(' UNSAVED-FOLDER-FLUSH')
await waitForEditorText(win, 'UNSAVED-FOLDER-FLUSH')

const folderHtmlParent = join(testDir, 'folder-html-out')
mkdirSync(folderHtmlParent, { recursive: true })
await app.evaluate(({ app }, targetDir) => {
  globalThis.__lastOpenDialogOpts = null
  app.emit('hushmark-test-open-dialog', (opts) => {
    globalThis.__lastOpenDialogOpts = opts
    return { canceled: false, filePaths: [targetDir] }
  })
}, folderHtmlParent)

await win.click('.tree-row:has-text("OrdnerExport")', { button: 'right' })
await win.waitForSelector('.menu-item:has-text("Als HTML exportieren")')
await win.click('.menu-item:has-text("Als HTML exportieren")')

const feExportRoot = join(folderHtmlParent, 'OrdnerExport-export')
const feIndexPath = join(feExportRoot, 'index.html')
const feHtmlCreated = await waitFor(() => existsSync(feIndexPath), 15000)
const feIndexHtml = feHtmlCreated ? readFileSync(feIndexPath, 'utf8') : ''
const feRootHtmlPath = join(feExportRoot, 'Übersicht.html')
const feSubHtmlPath = join(feExportRoot, 'Unter', 'Detail.html')
const feRootHtml = existsSync(feRootHtmlPath) ? readFileSync(feRootHtmlPath, 'utf8') : ''
const feSubHtml = existsSync(feSubHtmlPath) ? readFileSync(feSubHtmlPath, 'utf8') : ''
check(
  feHtmlCreated &&
    feIndexHtml.includes('OrdnerExport') &&
    feIndexHtml.includes('2 Notizen') &&
    feIndexHtml.includes('Übersicht.html') &&
    feIndexHtml.includes('Unter/Detail.html') &&
    !feIndexHtml.includes('Leer'),
  'Ordner-HTML-Export: index.html mit Inhaltsverzeichnis und ohne leeren Unterordner erstellt'
)
check(
  feRootHtml.includes('UNSAVED-FOLDER-FLUSH') &&
    feRootHtml.includes('<a href="Unter/Detail.html">Detail</a>') &&
    !feRootHtml.includes('href="Unter/Detail.html" target="_blank"') &&
    feRootHtml.includes('<span class="note-link">Aussen</span>') &&
    feRootHtml.includes('data:font/woff2;base64,') &&
    feSubHtml.includes('<a href="../Übersicht.html">Übersicht</a>') &&
    !feSubHtml.includes('data:font/woff2;base64,'),
  'Ordner-HTML-Export: ungespeicherter Text geflusht, interne Links umgeschrieben, externe als .note-link, KaTeX selektiv'
)

// Nach abgeschlossenem Flush-Save darf der PDF-Ordner-Export über die Palette keine .md-Datei mehr berühren
await waitForFile(() => feRootNote, (t) => t.includes('UNSAVED-FOLDER-FLUSH'))
const feRootBefore = readFileSync(feRootNote, 'utf8')
const feRootMtime = statSync(feRootNote).mtimeMs
const feSubBefore = readFileSync(feSubNote, 'utf8')
const feSubMtime = statSync(feSubNote).mtimeMs

const folderPdfOut = join(testDir, 'OrdnerExport.pdf')
await app.evaluate(({ app }, target) => {
  globalThis.__lastSaveDialogOpts = null
  app.emit('hushmark-test-save-dialog', (opts) => {
    globalThis.__lastSaveDialogOpts = opts
    return { canceled: false, filePath: target }
  })
}, folderPdfOut)

await openPalette(win, 'Ordner als PDF')
await win.waitForSelector('.palette-row.focus')
check(
  (await win.locator('.palette-row.focus .palette-title').innerText()).trim() === 'Ordner als PDF exportieren …',
  'Palette: „Ordner als PDF“ fokussiert „Ordner als PDF exportieren …“'
)
await win.keyboard.press('Enter')
await win.waitForSelector('.palette-row:has-text("OrdnerExport")')
await win.fill('.palette-input', 'OrdnerExport')
await win.waitForSelector('.palette-row.focus .palette-title:text-is("OrdnerExport")')
await win.keyboard.press('Enter')
await win.waitForSelector('.overlay', { state: 'detached' })

const fePdfCreated = await waitFor(() => existsSync(folderPdfOut), 20000)
const feSaveOpts = await app.evaluate(() => globalThis.__lastSaveDialogOpts)
const fePdfBuf = fePdfCreated ? readFileSync(folderPdfOut) : Buffer.alloc(0)
const fePdfLatin1 = fePdfBuf.toString('latin1')
check(
  fePdfCreated &&
    feSaveOpts?.defaultPath?.endsWith('OrdnerExport.pdf') &&
    fePdfBuf.length > 8000 &&
    fePdfBuf.subarray(0, 5).toString('ascii') === '%PDF-' &&
    fePdfLatin1.trimEnd().endsWith('%%EOF') &&
    fePdfBuf.includes('KaTeX'),
  `Ordner-PDF-Export: gemeinsames PDF mit KaTeX-Schrift erstellt (${fePdfBuf.length} Bytes)`
)
check(
  readFileSync(feRootNote, 'utf8') === feRootBefore &&
    statSync(feRootNote).mtimeMs === feRootMtime &&
    readFileSync(feSubNote, 'utf8') === feSubBefore &&
    statSync(feSubNote).mtimeMs === feSubMtime,
  'Ordner-PDF-Export lässt Notizdateien und Änderungszeiten unverändert'
)

// Leerer Ordner: Fehlermeldung ohne OS-Dialog
await app.evaluate(({ app }) => {
  globalThis.__emptyDialogCalled = false
  app.emit('hushmark-test-open-dialog', () => {
    globalThis.__emptyDialogCalled = true
    return { canceled: true, filePaths: [] }
  })
})
await win.click('.tree-row:has-text("LeererOrdner")', { button: 'right' })
await win.waitForSelector('.menu-item:has-text("Als HTML exportieren")')
await win.click('.menu-item:has-text("Als HTML exportieren")')
await win.waitForSelector('.toast.error:has-text("enthält keine Notizen")')
const emptyDialogCalled = await app.evaluate(() => globalThis.__emptyDialogCalled)
check(!emptyDialogCalled, 'Ordner-Export: leerer Ordner zeigt Fehler-Toast ohne OS-Dialog')

// Zielordner im Vault ablehnen
await app.evaluate(({ app }, vaultDir) => {
  app.emit('hushmark-test-open-dialog', () => ({ canceled: false, filePaths: [vaultDir] }))
}, vault)
await win.click('.tree-row:has-text("OrdnerExport")', { button: 'right' })
await win.waitForSelector('.menu-item:has-text("Als HTML exportieren")')
await win.click('.menu-item:has-text("Als HTML exportieren")')
await win.waitForSelector('.toast.error:has-text("ausserhalb des Notizordners")')
check(!existsSync(join(vault, 'OrdnerExport-export')), 'Ordner-Export: Ziel im Notizordner wird abgelehnt')

await app.evaluate(({ app }) => {
  app.emit('hushmark-test-open-dialog', null)
  app.emit('hushmark-test-save-dialog', null)
})

// ---------- 9l. Suche (Multi-Term & Ranking) ----------
const suDir = join(vault, 'SucheTest')
mkdirSync(suDir, { recursive: true })
writeFileSync(
  join(suDir, 'Übersichtskarte.md'),
  '---\nid: 01JSEARCHUP0000001\ntitle: Übersichtskarte\ncreated: 2026-11-06T14:32:00+01:00\nupdated: 2026-11-06T15:10:00+01:00\nschema: 1\n---\n\nUnverwandter Text.\n'
)
writeFileSync(
  join(suDir, 'Übersichtskarte Straße.md'),
  '---\nid: 01JSEARCHUP0000002\ntitle: Übersichtskarte Straße\ncreated: 2026-11-06T14:33:00+01:00\nupdated: 2026-11-06T15:11:00+01:00\nschema: 1\n---\n\nPlan für Q4.\n'
)
writeFileSync(
  join(suDir, 'Notiz.md'),
  '---\nid: 01JSEARCHUP0000003\ntitle: Notiz\ncreated: 2026-11-06T14:34:00+01:00\nupdated: 2026-11-06T15:12:00+01:00\nschema: 1\n---\n\nDie **Übersichtskarte** liegt in der Straße 12 beim [Plan](Plan.md).\n'
)
await win.waitForSelector('.tree-row:has-text("SucheTest")')

// Ctrl+P: Akzent-/ß-Faltung, Ranking (Exakt vor Präfix) und <mark>-Hervorhebung
await win.keyboard.press('Control+P')
await waitForFocus(win, '.overlay .search-input')
await win.keyboard.type('ubersichtskarte')
await win.waitForFunction(() => document.querySelectorAll('.search-hit').length === 2)
const titleHitOrder = await win.evaluate(() =>
  [...document.querySelectorAll('.search-hit .hit-title')].map((el) => el.textContent?.trim())
)
const titleMarkCount = await win.locator('.search-hit .hit-title mark').count()
check(
  titleHitOrder[0] === 'Übersichtskarte' && titleHitOrder[1] === 'Übersichtskarte Straße' && titleMarkCount === 2,
  `Titelsuche: Akzentfaltung, Ranking und <mark> (${titleHitOrder.join(', ')})`
)
await win.keyboard.press('Escape')
await win.waitForSelector('.overlay', { state: 'detached' })

// Ctrl+Shift+F: Multi-Term, ß-Faltung, Ranking (Titel vor Inhalt) und bereinigter Snippet mit <mark>
await win.keyboard.press('Control+Shift+F')
await waitForFocus(win, '.overlay .search-input')
await win.keyboard.type('ubersichtskarte strasse')
await win.waitForFunction(() => document.querySelectorAll('.search-hit').length === 2)
const fullHits = await win.evaluate(() =>
  [...document.querySelectorAll('.search-hit')].map((row) => ({
    title: row.querySelector('.hit-title')?.textContent?.trim() ?? '',
    snippet: row.querySelector('.hit-snippet')?.textContent?.trim() ?? '',
    marks: [...row.querySelectorAll('mark')].map((m) => m.textContent ?? '')
  }))
)
check(
  fullHits[0]?.title === 'Übersichtskarte Straße' &&
    fullHits[0]?.snippet === '' &&
    fullHits[1]?.title === 'Notiz' &&
    fullHits[1]?.snippet.includes('Übersichtskarte') &&
    fullHits[1]?.snippet.includes('Straße') &&
    !fullHits[1]?.snippet.includes('**') &&
    !fullHits[1]?.snippet.includes('(Plan.md)') &&
    fullHits[0]?.marks.length === 2 &&
    fullHits[1]?.marks.length === 2,
  `Volltextsuche: Multi-Term, ß-Faltung, Ranking und Snippet-Marks (${fullHits.map((h) => h.title).join(', ')})`
)
await win.keyboard.press('Escape')
await win.waitForSelector('.overlay', { state: 'detached' })

// ---------- 9k. Tabellen bearbeiten ----------
await createNote(win, 'Tabellen Test')
await openPalette(win, 'tabelle')
await win.waitForSelector('.palette-row:has(.palette-title:text-is("Tabelle"))')
await win.click('.palette-row:has(.palette-title:text-is("Tabelle"))')
await win.waitForSelector('.note-view.active .tiptap table')
check((await win.locator('.note-view.active .tiptap table tr').count()) === 3, 'Tabelle: Standardgröße 3 Zeilen')
check((await win.locator('.note-view.active .tiptap table th').count()) === 3, 'Tabelle: 3 Kopfzellen')

const ribbonHtml = await win.locator('#ribbon').innerHTML()
check(!ribbonHtml.includes('Zeile') && !ribbonHtml.includes('Spalte'), 'Ribbon bleibt ruhig ohne Tabellen-Buttons')

// Kopfzelle tippen, Enter springt in nächste Zeile, Shift+Enter fügt keinen Umbruch ein
await win.keyboard.type('KopfA')
await win.keyboard.press('Enter')
await win.keyboard.type('Wert1')
await win.keyboard.press('Shift+Enter')
await win.keyboard.type('Mehr')
const cellBodyText = await win.locator('.note-view.active .tiptap table tr').nth(1).locator('td').first().innerText()
check(cellBodyText.includes('Wert1Mehr'), 'Enter springt in nächste Zeile, Shift+Enter bleibt in derselben Zeile')
check((await win.locator('.note-view.active .tiptap table br:not(.ProseMirror-trailingBreak)').count()) === 0, 'Keine <br>-Elemente in Tabellenzellen')

// Palette in Kopfzeile blendet unzulässige Zeilenaktionen aus
await win.locator('.note-view.active .tiptap table th').first().click()
await openPalette(win, 'zeile')
await win.waitForSelector('.palette-row:has-text("Zeile darunter einfügen")')
check((await win.locator('.palette-row:has-text("Zeile darüber einfügen")').count()) === 0, 'Palette: Zeile darüber in Kopfzeile ausgeblendet')
check((await win.locator('.palette-row:has-text("Zeile löschen")').count()) === 0, 'Palette: Zeile löschen in Kopfzeile ausgeblendet')
await win.keyboard.press('Escape')

// Palette in Körperzelle: Zeile darüber, Spalte rechts, Spalte zentriert
await win.locator('.note-view.active .tiptap table td').first().click()
await openPalette(win, 'zeile darüber')
await win.waitForSelector('.palette-row:has-text("Zeile darüber einfügen")')
await win.click('.palette-row:has-text("Zeile darüber einfügen")')
await waitFor(async () => (await win.locator('.note-view.active .tiptap table tr').count()) === 4)
check((await win.locator('.note-view.active .tiptap table tr').count()) === 4, 'Palette: Zeile darüber eingefügt (4 Zeilen)')

await openPalette(win, 'spalte rechts')
await win.waitForSelector('.palette-row:has-text("Spalte rechts einfügen")')
await win.click('.palette-row:has-text("Spalte rechts einfügen")')
await waitFor(async () => (await win.locator('.note-view.active .tiptap table th').count()) === 4)
check((await win.locator('.note-view.active .tiptap table th').count()) === 4, 'Palette: Spalte rechts eingefügt (4 Spalten)')

await win.locator('.note-view.active .tiptap table th').first().click()
await openPalette(win, 'spalte zentriert')
await win.waitForSelector('.palette-row:has-text("Spalte zentriert")')
await win.click('.palette-row:has-text("Spalte zentriert")')

// Rechtsklick-Kontextmenü: Zeile und Spalte löschen
await win.locator('.note-view.active .tiptap table tr').nth(1).locator('td').first().click({ button: 'right' })
await win.waitForSelector('.menu .menu-item:has-text("Zeile löschen")')
await win.click('.menu .menu-item:has-text("Zeile löschen")')
await waitFor(async () => (await win.locator('.note-view.active .tiptap table tr').count()) === 3)
check((await win.locator('.note-view.active .tiptap table tr').count()) === 3, 'Kontextmenü: Zeile gelöscht (wieder 3 Zeilen)')

await win.locator('.note-view.active .tiptap table tr').nth(1).locator('td').nth(1).click({ button: 'right' })
await win.waitForSelector('.menu .menu-item:has-text("Spalte löschen")')
await win.click('.menu .menu-item:has-text("Spalte löschen")')
await waitFor(async () => (await win.locator('.note-view.active .tiptap table th').count()) === 3)
check((await win.locator('.note-view.active .tiptap table th').count()) === 3, 'Kontextmenü: Spalte gelöscht (wieder 3 Spalten)')

const tableMd = await waitForFile(
  () => findMd('Tabellen Test.md'),
  (t) => t.includes('KopfA') && t.includes('Wert1Mehr') && /:-+:/.test(t)
)
check(
  tableMd.includes('KopfA') && tableMd.includes('Wert1Mehr') && /:-+:/.test(tableMd) && !tableMd.includes('<br>'),
  'Tabelle als sauberes GFM mit Ausrichtung und ohne <br> gespeichert'
)

// Neustart: Tabelle und Ausrichtung überleben Reload unverändert
await app.close()
;({ app, win } = await launch())
await win.waitForSelector('.note-view.active .tiptap table th')
check((await win.locator('.note-view.active .tiptap table tr').count()) === 3, 'Neustart: 3 Tabellenzeilen wiederhergestellt')
check((await win.locator('.note-view.active .tiptap table th').count()) === 3, 'Neustart: 3 Kopfzellen wiederhergestellt')
const reloadedHeaderStyle = await win.locator('.note-view.active .tiptap table th').first().getAttribute('style')
check(!!reloadedHeaderStyle?.includes('center'), 'Neustart: Spaltenausrichtung zentriert erhalten')
check(!readFileSync(findMd('Tabellen Test.md'), 'utf8').includes('<br>'), 'Neustart: gespeicherte Tabellendatei ohne <br>')

// Tabelle per Kontextmenü löschen
await win.locator('.note-view.active .tiptap table td').first().click({ button: 'right' })
await win.waitForSelector('.menu .menu-item:has-text("Tabelle löschen")')
await win.click('.menu .menu-item:has-text("Tabelle löschen")')
await waitFor(async () => (await win.locator('.note-view.active .tiptap table').count()) === 0)
const tableDeletedMd = await waitForFile(() => findMd('Tabellen Test.md'), (t) => !t.includes('KopfA'))
check(!tableDeletedMd.includes('|'), 'Kontextmenü: Tabelle vollständig gelöscht')

// ---------- 9m. Semantische Suche ----------
const semDir = join(vault, 'SemantikTest')
mkdirSync(semDir, { recursive: true })
writeFileSync(
  join(semDir, 'Cloud Ausgaben.md'),
  '---\nid: 01JSEMANTIC0000001\ntitle: Cloud Ausgaben\ncreated: 2026-11-06T14:32:00+01:00\nupdated: 2026-11-06T15:10:00+01:00\nschema: 1\n---\n\n# Infrastruktur\n\nDie monatlichen Kosten für Server und Hosting im Büro steigen.\n'
)
writeFileSync(
  join(semDir, 'Küche.md'),
  '---\nid: 01JSEMANTIC0000002\ntitle: Küche\ncreated: 2026-11-06T14:33:00+01:00\nupdated: 2026-11-06T15:11:00+01:00\nschema: 1\n---\n\nTomatensuppe kochen.\n'
)
await win.waitForSelector('.tree-row:has-text("SemantikTest")')

// Palette: "Semantische Suche …" öffnet direkt im Semantisch-Modus und findet Synonyme über Sprachgrenzen hinweg
await openPalette(win, 'Semantische Suche')
await win.waitForSelector('.palette-row:has(.palette-title:text-is("Semantische Suche …"))')
await win.click('.palette-row:has(.palette-title:text-is("Semantische Suche …"))')
await waitForFocus(win, '.overlay .search-input')
check((await win.locator('.search-modes .chip.on').innerText()).trim() === 'Semantisch', 'Semantische Suche: Chip „Semantisch“ ist aktiv')

await win.keyboard.type('expenses in buero')
await win.waitForSelector('.search-hit .hit-score')
const semHits = await win.evaluate(() =>
  [...document.querySelectorAll('.search-hit')].map((row) => ({
    title: row.querySelector('.hit-title')?.textContent?.trim() ?? '',
    score: row.querySelector('.hit-score')?.textContent?.trim() ?? '',
    heading: row.querySelector('.hit-heading')?.textContent?.trim() ?? '',
    snippet: row.querySelector('.hit-snippet.semantic')?.textContent?.trim() ?? '',
    marks: [...row.querySelectorAll('mark')].map((m) => m.textContent ?? '')
  }))
)
check(
  semHits[0]?.title === 'Cloud Ausgaben' &&
    /^\d+%$/.test(semHits[0]?.score ?? '') &&
    semHits[0]?.heading === 'Infrastruktur' &&
    semHits[0]?.snippet.includes('Kosten') &&
    semHits[0]?.marks.length >= 2,
  `Semantische Suche: Synonym- & Digraph-Match, Score, Heading und Marks (${semHits[0]?.title}, ${semHits[0]?.score})`
)
await win.keyboard.press('Escape')
await win.waitForSelector('.overlay', { state: 'detached' })

// Tab-Zyklus: Titel -> Volltext -> Semantisch -> Titel
await win.keyboard.press('Control+P')
await waitForFocus(win, '.overlay .search-input')
await win.keyboard.press('Tab')
await win.keyboard.press('Tab')
check((await win.locator('.search-modes .chip.on').innerText()).trim() === 'Semantisch', 'Tab-Zyklus wechselt bis Semantisch')
await win.keyboard.press('Tab')
check((await win.locator('.search-modes .chip.on').innerText()).trim() === 'Titel', 'Tab-Zyklus kehrt zu Titel zurück')
await win.keyboard.press('Escape')
await win.waitForSelector('.overlay', { state: 'detached' })

// ---------- 9n. Mermaid-Diagramme ----------
await createNote(win, 'Mermaid Test')
await waitFor(() => findMd('Mermaid Test.md'))
const mermaidMd = [
  '```Mermaid',
  'graph TD',
  '  Start --> Ende',
  '```',
  '',
  '```mermaid',
  'ungueltig %%% syntax',
  '```',
  '',
  'Nachbarabsatz'
].join('\n')
await win.evaluate((text) => {
  const dt = new DataTransfer()
  dt.setData('text/plain', text)
  const target = document.querySelector('.note-view.active .tiptap')
  target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
}, mermaidMd)
await waitForFile(() => findMd('Mermaid Test.md'), (t) => t.includes('Nachbarabsatz'))
await win.waitForSelector('.note-view.active .tiptap .mermaid-block.mermaid-ready .mermaid-preview svg')
const mermaidState = await win.evaluate(() => {
  const blocks = [...document.querySelectorAll('.note-view.active .tiptap .mermaid-block')]
  const ready = blocks[0]
  const err = blocks[1]
  const svg = ready?.querySelector('.mermaid-preview svg')
  const rect = svg?.getBoundingClientRect()
  return {
    count: blocks.length,
    hasSvg: !!svg,
    svgWidth: rect?.width ?? 0,
    svgHeight: rect?.height ?? 0,
    readySourceHidden: ready ? getComputedStyle(ready.querySelector('.mermaid-source')).display === 'none' : false,
    errActive: err?.classList.contains('mermaid-error') ?? false,
    errHint: err?.querySelector('.mermaid-hint')?.textContent ?? '',
    errSourceVisible: err ? getComputedStyle(err.querySelector('.mermaid-source')).display !== 'none' : false
  }
})
check(
  mermaidState.count === 2 &&
    mermaidState.hasSvg &&
    mermaidState.svgWidth > 0 &&
    mermaidState.svgHeight > 0 &&
    mermaidState.readySourceHidden &&
    mermaidState.errActive &&
    mermaidState.errHint === 'Diagramm-Syntaxfehler' &&
    mermaidState.errSourceVisible,
  'Mermaid im Editor: gültiges Diagramm als SVG gerendert, ungültiges zeigt Quelltext mit Hinweis Diagramm-Syntaxfehler'
)
check(
  readFileSync(findMd('Mermaid Test.md'), 'utf8').includes('```Mermaid\ngraph TD\n  Start --> Ende\n```'),
  'Mermaid im Editor: Gross-/Kleinschreibung ```Mermaid bleibt unverändert'
)

// Klick auf Vorschau öffnet den echten ProseMirror-Quelltext, Verlassen rendert erneut
await win.locator('.note-view.active .tiptap .mermaid-block.mermaid-ready .mermaid-preview').click()
await win.waitForSelector('.note-view.active .tiptap .mermaid-block.mermaid-editing')
await win.keyboard.press('Enter')
await win.keyboard.type('  Ende --> Ziel')
await waitForEditorText(win, 'Ende --> Ziel')
await win.locator('.note-view.active .tiptap p', { hasText: 'Nachbarabsatz' }).click()
await win.waitForSelector('.note-view.active .tiptap .mermaid-block.mermaid-editing', { state: 'detached' })
await win.waitForFunction(() => {
  const svg = document.querySelector('.note-view.active .tiptap .mermaid-block.mermaid-ready .mermaid-preview svg')
  return !!svg && (svg.textContent ?? '').includes('Ziel')
})
const mermaidSaved = await waitForFile(() => findMd('Mermaid Test.md'), (t) => t.includes('Ende --> Ziel'))
check(mermaidSaved.includes('Ende --> Ziel'), 'Mermaid Klick-zum-Bearbeiten: Bearbeitung gespeichert und Vorschau aktualisiert')

// Themenwechsel: Dunkelmodus rendert Diagramm neu ohne Datei zu verändern
const mermaidFile = findMd('Mermaid Test.md')
const mermaidBeforeTheme = readFileSync(mermaidFile, 'utf8')
const mermaidMtime = statSync(mermaidFile).mtimeMs
await openPalette(win, 'Design: Dunkel')
await win.waitForSelector('.palette-row.focus')
await win.keyboard.press('Enter')
await win.waitForSelector('.overlay', { state: 'detached' })
await win.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
await win.waitForFunction(() => {
  const svg = document.querySelector('.note-view.active .tiptap .mermaid-block.mermaid-ready .mermaid-preview svg')
  return !!svg && svg.getBoundingClientRect().width > 0
})
await sleep(900)
check(
  readFileSync(mermaidFile, 'utf8') === mermaidBeforeTheme && statSync(mermaidFile).mtimeMs === mermaidMtime,
  'Mermaid im Dunkelmodus: Diagramm neu gerendert ohne Datei zu ändern'
)
await openPalette(win, 'Design: Hell')
await win.waitForSelector('.palette-row.focus')
await win.keyboard.press('Enter')
await win.waitForSelector('.overlay', { state: 'detached' })
await win.waitForFunction(() => {
  const notDark = document.documentElement.dataset.theme !== 'dark'
  const svg = document.querySelector('.note-view.active .tiptap .mermaid-block.mermaid-ready .mermaid-preview svg')
  return notDark && !!svg && svg.getBoundingClientRect().width > 0
})
await openPalette(win, 'Design: System')
await win.waitForSelector('.palette-row.focus')
await win.keyboard.press('Enter')
await win.waitForSelector('.overlay', { state: 'detached' })
await waitFor(() => readConfig().ui?.theme === 'system')
await win.waitForFunction(() => {
  const svg = document.querySelector('.note-view.active .tiptap .mermaid-block.mermaid-ready .mermaid-preview svg')
  return !!svg && svg.getBoundingClientRect().width > 0
})

// Export (HTML & PDF) mit vorab gerendertem SVG und Code-Fallback für Syntaxfehler
const mermaidHtmlOut = join(testDir, 'Mermaid Test.html')
await app.evaluate(({ app }, target) => {
  app.emit('hushmark-test-save-dialog', () => ({ canceled: false, filePath: target }))
}, mermaidHtmlOut)
await openPalette(win, 'Als HTML exportieren')
await win.waitForSelector('.palette-row:has(.palette-title:text-is("Als HTML exportieren …"))')
await win.click('.palette-row:has(.palette-title:text-is("Als HTML exportieren …"))')
await win.waitForSelector('.overlay', { state: 'detached' })
const mermaidHtmlCreated = await waitFor(() => existsSync(mermaidHtmlOut), 15000)
const mermaidExportedHtml = mermaidHtmlCreated ? readFileSync(mermaidHtmlOut, 'utf8') : ''
check(
  mermaidHtmlCreated &&
    mermaidExportedHtml.includes('<figure class="mermaid-diagram"><svg') &&
    mermaidExportedHtml.includes('<pre><code class="language-mermaid">ungueltig %%% syntax</code></pre>') &&
    !mermaidExportedHtml.includes('<script') &&
    mermaidExportedHtml.includes("default-src 'none'"),
  'Mermaid HTML-Export: statisches SVG, Code-Fallback für Syntaxfehler, kein JavaScript'
)

const mermaidPdfOut = join(testDir, 'Mermaid Test.pdf')
await app.evaluate(({ app }, target) => {
  app.emit('hushmark-test-save-dialog', () => ({ canceled: false, filePath: target }))
}, mermaidPdfOut)
await openPalette(win, 'Als PDF exportieren')
await win.waitForSelector('.palette-row:has(.palette-title:text-is("Als PDF exportieren …"))')
await win.click('.palette-row:has(.palette-title:text-is("Als PDF exportieren …"))')
await win.waitForSelector('.overlay', { state: 'detached' })
const mermaidPdfCreated = await waitFor(() => existsSync(mermaidPdfOut), 20000)
const mermaidPdfBuf = mermaidPdfCreated ? readFileSync(mermaidPdfOut) : Buffer.alloc(0)
check(
  mermaidPdfCreated &&
    mermaidPdfBuf.length > 5000 &&
    mermaidPdfBuf.subarray(0, 5).toString('ascii') === '%PDF-' &&
    mermaidPdfBuf.toString('latin1').trimEnd().endsWith('%%EOF'),
  `Mermaid PDF-Export: gültiges PDF (${mermaidPdfBuf.length} Bytes)`
)
await app.evaluate(({ app }) => app.emit('hushmark-test-save-dialog', null))

// ---------- 7n. CLI --action ueber Single-Instance Named Pipe ----------
{
  const runAction = (action) =>
    new Promise((resolve) => {
      execFile(electronPath, [root, '--action', action], { env, timeout: 10000 }, (err) => resolve(!err))
    })

  const focusOnOk = await runAction('focus-mode')
  await win.waitForSelector('#app.focus-mode')
  const focusOffOk = await runAction('focus-mode')
  await win.waitForSelector('#app:not(.focus-mode)')
  check(focusOnOk && focusOffOk, 'CLI --action focus-mode schaltet Fokus-Modus ueber Named Pipe um')

  const now = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  const todayTitle = `${pad(now.getDate())}.${pad(now.getMonth() + 1)}.${now.getFullYear()}`
  const todayOk = await runAction('open-today')
  await waitFor(() => existsSync(join(vault, 'Inbox', `${todayTitle}.md`)))
  await win.waitForFunction(
    (t) => document.querySelector('.note-view.active .note-title')?.value === t,
    todayTitle
  )
  check(todayOk, `CLI --action open-today legt Inbox/${todayTitle}.md an und oeffnet sie`)

  const unknownOk = await runAction('unknown-action')
  check(!unknownOk, 'CLI --action mit unbekannter Aktion liefert Fehler-Exitcode')
}

// ---------- 9o. Dump-Liste lokal aufräumen ----------
{
  // Bei normaler Notiz weder in Palette noch im Explorer-Kontextmenü verfügbar
  await openPalette(win, 'Dump-Liste aufräumen')
  await win.waitForSelector('.search-empty')
  check(
    (await win.locator('.palette-row[data-id="dump.tidy"]').count()) === 0,
    'Palette: Dump-Liste aufräumen bei normaler Notiz ausgeblendet'
  )
  await win.keyboard.press('Escape')
  await win.waitForSelector('.overlay', { state: 'detached' })

  await win.click('.tree-row:has-text("Mermaid Test")', { button: 'right' })
  await win.waitForSelector('.menu')
  check(
    (await win.locator('.menu .menu-item:has-text("Dump-Liste aufräumen …")').count()) === 0,
    'Kontextmenü: Dump-Liste aufräumen bei normaler Notiz ausgeblendet'
  )
  await win.keyboard.press('Escape')
  await win.waitForSelector('.menu', { state: 'detached' })

  // Zur Dump-Liste wechseln und einen erledigten Eintrag für den Byte-für-Byte-Test anlegen
  await win.click('.tab:has(.tab-title:text-is("Dump"))')
  await win.waitForSelector('.tab.active .tab-title:text-is("Dump")')
  await win.waitForSelector('.tree-row:has(.label:text-is("Dump"))')
  await win.click('.note-view.active ul[data-type="taskList"] > li:has-text("Von Claude") input[type="checkbox"]')
  await waitForFile(dumpFile, (t) => /## Erledigt[\s\S]*- \[x\] Von Claude/.test(t))
  await win.waitForSelector('#ribbon .save-status.saved')
  const beforeTidyRaw = readFileSync(dumpFile, 'utf8')
  const erledigtIdx = beforeTidyRaw.indexOf('## Erledigt')
  const erledigtSlice = beforeTidyRaw.slice(erledigtIdx)

  // Fehlende Claude-CLI über HUSHMARK_CLAUDE_BIN liefert klare deutsche Fehlermeldung im Explorer-Kontextmenü
  await app.evaluate(({ app }) => {
    app.emit('hushmark-test-tidy-runner', null)
    process.env.HUSHMARK_CLAUDE_BIN = 'hushmark-missing-claude-cli-e2e'
  })
  await win.click('.tree-row:has(.label:text-is("Dump"))', { button: 'right' })
  await win.waitForSelector('.menu .menu-item:has-text("Dump-Liste aufräumen …")')
  await win.click('.menu .menu-item:has-text("Dump-Liste aufräumen …")')
  const enoentToast = win.locator('.toast.error:has-text("nicht gefunden")')
  await enoentToast.waitFor()
  check((await enoentToast.count()) === 1, `Dump-Aufräumen ENOENT-Hinweis: ${await enoentToast.innerText()}`)
  await app.evaluate(() => {
    delete process.env.HUSHMARK_CLAUDE_BIN
  })

  // Fortschrittsdialog mit Esc abbrechen -> Datei bleibt unverändert
  await app.evaluate(({ app }) => {
    globalThis.__e2eTidyAborted = false
    app.emit('hushmark-test-tidy-runner', (_bin, _args, _stdin, opts) => {
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => resolve({ stdout: '- [ ] spät', stderr: '' }), 10000)
        opts.signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(t)
            globalThis.__e2eTidyAborted = true
            const err = new Error('aborted')
            err.name = 'AbortError'
            reject(err)
          },
          { once: true }
        )
      })
    })
  })
  await openPalette(win, 'Dump-Liste aufräumen')
  await win.waitForSelector('.palette-row.focus .palette-title:text-is("Dump-Liste aufräumen …")')
  await win.keyboard.press('Enter')
  await win.waitForSelector('.dialog.tidy-progress')
  await win.keyboard.press('Escape')
  await win.waitForSelector('.overlay', { state: 'detached' })
  await waitFor(() => app.evaluate(() => globalThis.__e2eTidyAborted === true))
  check(readFileSync(dumpFile, 'utf8') === beforeTidyRaw, 'Dump-Aufräumen: Esc im Fortschrittsdialog lässt Datei unverändert')

  // Offener Tab mit ungespeicherter Änderung -> Vorschau-Modal -> Übernehmen -> Frontmatter & Erledigt byte-gleich
  await app.evaluate(({ app }) => {
    app.emit('hushmark-test-tidy-runner', async (_bin, args, stdin, opts) => {
      if (!opts.windowsHide || !args.includes('--no-session-persistence') || !stdin.includes('E2E-Flush')) {
        throw new Error('Unerwarteter Runner-Aufruf')
      }
      return {
        stdout: '```markdown\n## Fokus\n- [ ] Zweite Idee (aufgeräumt)\n```',
        stderr: ''
      }
    })
  })
  await win.click('.note-view.active ul[data-type="taskList"] > li:has-text("Zweite Idee") p')
  await waitForEditorFocus(win)
  await win.keyboard.press('End')
  await win.keyboard.type(' E2E-Flush')
  await waitForEditorText(win, 'E2E-Flush')

  await openPalette(win, 'Dump-Liste aufräumen')
  await win.waitForSelector('.palette-row.focus .palette-title:text-is("Dump-Liste aufräumen …")')
  await win.keyboard.press('Enter')
  await win.waitForSelector('.dialog.tidy-modal')
  const tidyModalState = await win.evaluate(() => {
    const modal = document.querySelector('.dialog.tidy-modal')
    return {
      note: modal?.querySelector('.tidy-note')?.textContent ?? '',
      maxWidth: modal ? parseFloat(getComputedStyle(modal).maxWidth) : 0,
      hasAdd: (modal?.querySelectorAll('.tidy-diff-add').length ?? 0) > 0,
      hasDel: (modal?.querySelectorAll('.tidy-diff-del').length ?? 0) > 0
    }
  })
  check(
    tidyModalState.note === 'Frontmatter und „Erledigt“ bleiben unverändert.' &&
      tidyModalState.maxWidth > 0 &&
      tidyModalState.maxWidth <= 640 &&
      tidyModalState.hasAdd &&
      tidyModalState.hasDel,
    `Dump-Aufräumen Vorschau-Modal korrekt (${JSON.stringify(tidyModalState)})`
  )
  await win.screenshot({ path: join(shots, '13-dump-tidy.png') })
  await win.click('.dialog.tidy-modal .tidy-apply')
  await win.waitForSelector('.overlay', { state: 'detached' })

  const afterTidyRaw = await waitForFile(dumpFile, (t) => t.includes('Zweite Idee (aufgeräumt)'))
  check(
    afterTidyRaw.includes('## Fokus') &&
      afterTidyRaw.includes('- [ ] Zweite Idee (aufgeräumt)') &&
      afterTidyRaw.includes('dump: true') &&
      afterTidyRaw.endsWith(erledigtSlice),
    'Dump-Aufräumen: offener Bereich aktualisiert, Frontmatter und „Erledigt“ byte-genau erhalten'
  )
  await waitForEditorText(win, 'Zweite Idee (aufgeräumt)')
  // Wait past watchVault's 300 ms debounce so any false external-change toast would have fired.
  await sleep(450)
  check(
    (await win.locator('.toast', { hasText: 'ausserhalb geändert' }).count()) === 0,
    'Dump-Aufräumen: offener Tab sauber neu geladen ohne Konflikthinweis'
  )
  await app.evaluate(({ app }) => {
    app.emit('hushmark-test-tidy-runner', null)
    delete globalThis.__e2eTidyAborted
  })
}

// ---------- 9p. Einstellungen-Modal ----------
{
  await win.waitForSelector('#ribbon .save-status.saved')
  const beforeSettingsRaw = readFileSync(dumpFile, 'utf8')

  await win.click('#settings-btn')
  await win.waitForSelector('.dialog.settings-modal')
  const generalOk = await win.evaluate(() => {
    const tab = document.querySelector('#settings-tab-general')
    const path = document.querySelector('.settings-path')?.textContent ?? ''
    return tab?.getAttribute('aria-selected') === 'true' && path.length > 0
  })
  check(generalOk, 'Einstellungen-Modal öffnet auf Reiter Allgemein mit Notizordner-Pfad')

  await win.click('#settings-tab-shortcuts')
  await win.waitForSelector('#settings-panel-shortcuts:not([hidden]) .settings-kbd-row')
  const totalShortcuts = await win.locator('.settings-kbd-row').count()
  await win.fill('.settings-shortcut-filter', 'Schnell erfassen')
  const filteredTitles = await win.locator('.settings-kbd-title').allInnerTexts()
  check(
    totalShortcuts > 15 &&
      filteredTitles.length < totalShortcuts &&
      filteredTitles.includes('Schnell erfassen') &&
      filteredTitles.includes('Diktieren in Schnell erfassen'),
    `Tastenkürzel-Filter zeigt passende Einträge (${filteredTitles.length}/${totalShortcuts})`
  )
  await win.screenshot({ path: join(shots, '14-settings.png') })

  await win.keyboard.press('Escape')
  await win.waitForSelector('.overlay', { state: 'detached' })

  // Ctrl+, öffnet Einstellungen ebenfalls; Esc schliesst ohne Änderung an der offenen Notiz
  await win.keyboard.press('Control+,')
  await win.waitForSelector('.dialog.settings-modal')
  await win.keyboard.press('Escape')
  await win.waitForSelector('.overlay', { state: 'detached' })
  await win.waitForSelector('#ribbon .save-status.saved')
  check(
    readFileSync(dumpFile, 'utf8') === beforeSettingsRaw,
    'Einstellungen öffnen und schliessen verändert die aktive Notiz nicht'
  )
}

// ---------- 9l. Opt-in Backup & Safe Restore ----------
{
  const backupDir = join(testDir, 'backup-target')
  const restoreDir = join(testDir, 'backup-restored')

  await openPalette(win, 'Backup einrichten')
  await win.waitForSelector('.palette-row.focus .palette-title:text-is("Backup einrichten …")')
  await win.keyboard.press('Enter')
  await win.waitForSelector('.dialog.backup-modal')

  await win.check('#backup-enabled')
  await win.fill('#backup-folder', backupDir)
  await win.click('.dialog.backup-modal .backup-test')
  await win.waitForFunction(() => {
    const fb = document.querySelector('.dialog.backup-modal .backup-feedback')
    return !!fb && !fb.hidden && (fb.textContent ?? '').includes('Ordner erreichbar')
  })

  await win.click('.dialog.backup-modal .backup-run')
  await win.waitForFunction(() => {
    const fb = document.querySelector('.dialog.backup-modal .backup-feedback')
    return !!fb && !fb.hidden && (fb.textContent ?? '').includes('Sicherung erstellt')
  })

  const zips = readdirSync(backupDir).filter((f) => /^hushmark-.*\.zip$/.test(f))
  check(zips.length === 1, `Backup: .zip Snapshot im Zielordner erstellt (${zips.join(', ')})`)

  await win.click('.dialog.backup-modal .backup-open-restore')
  await win.waitForSelector('.dialog.backup-restore-modal .backup-snapshot-row')
  await win.fill('#restore-dest', restoreDir)
  await win.click('.dialog.backup-restore-modal .restore-confirm')
  await win.waitForSelector('.overlay', { state: 'detached' })

  check(
    existsSync(restoreDir) && existsSync(join(restoreDir, 'Meeting Q4.md')),
    'Backup Safe Restore: Notizen verifiziert in neuen leeren Ordner wiederhergestellt'
  )
}

// ---------- 8. Löschen mit Bestätigung ----------
await win.click('.tree-row:has-text("Meeting Q4")', { button: 'right' })
await win.click('.menu-item:has-text("Löschen")')
await win.waitForSelector('.dialog')
check((await win.locator('.dialog').count()) === 1, 'Bestätigungsdialog erscheint')
await win.screenshot({ path: join(shots, '6-loeschen.png') })
await win.click('.dialog .btn-danger')
// Der erste shell.trashItem-Aufruf braucht unter Windows bis ca. 2 s
for (let i = 0; i < 50 && existsSync(join(vault, 'Meeting Q4.md')); i++) await sleep(100)
check(!existsSync(join(vault, 'Meeting Q4.md')), 'Notiz gelöscht (Papierkorb)')

check((await focusTaken(app)) === 0, 'Kein Fenster hat den Fokus genommen (Neustart)')
await app.evaluate(({ app }) => app.exit(0))
console.log(`\n${failed === 0 ? 'ALLE TESTS OK' : failed + ' FEHLER'} – Screenshots: ${shots}\nTestordner: ${testDir}`)
await sleep(500)
killOrphans()
process.exit(failed ? 1 : 0)
