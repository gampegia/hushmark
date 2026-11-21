// Automatischer Oberflächentest mit der echten App.
// Startet die gebaute App mit einem Test-Notizordner, tippt, beendet hart (wie Absturz) und prüft die Dateien.
// Aufruf: npm run build && node scripts/e2e.mjs [screenshot-ordner]
import { _electron as electron } from 'playwright-core'
import { existsSync, mkdtempSync, readFileSync, readdirSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'

// Nach hartem Abschuss liegengebliebene Kindprozesse dieser Electron-Version aufräumen
const killOrphans = () => { try { execSync(`powershell -NoProfile -Command "Get-Process electron -EA 0 | Where-Object Path -like '*hushmark*' | Stop-Process -Force"`) } catch {} }

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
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

async function launch() {
  const app = await electron.launch({ args: [root], env, cwd: root })
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1280, height: 800 }).catch(() => {})
  await win.waitForSelector('#tree')
  await sleep(400)
  return { app, win }
}

// ---------- 1. Start ----------
let { app, win } = await launch()
await win.screenshot({ path: join(shots, '1-leer.png') })
check(existsSync(join(vault, 'Inbox')), 'Notizordner + Inbox angelegt')

// ---------- 2. Neue Notiz mit Titel + Formatierung ----------
await win.click('#new-note')
await sleep(300)
await win.keyboard.type('Meeting: Q4?')
await win.keyboard.press('Enter')
await win.keyboard.type('## Agenda')
await win.keyboard.press('Enter')
await win.keyboard.type('[] Budget besprechen')
await win.keyboard.press('Enter')
await win.keyboard.type('Termin festlegen')
await win.keyboard.press('Enter')
await win.keyboard.press('Enter')
await win.keyboard.type('Wichtig: Deadline ist Freitag. Doku: https://example.com ')
// letztes Wort markieren und per Ribbon markieren (Highlight)
await win.keyboard.press('Shift+Home')
await win.click('button.rb[title^="Fett"]')
await sleep(900)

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
await win.keyboard.type('Projekte')
await win.keyboard.press('Enter')
await sleep(500)
check(existsSync(join(vault, 'Projekte')), 'Ordner angelegt')

// ---------- 4. Zweite Notiz aus Vorlage im Ordner (Tabs) ----------
await win.click('#new-note-menu')
await sleep(200)
await win.click('.menu-item:has-text("Meeting")')
await sleep(500)
await win.keyboard.type('Alice, Bob')
await sleep(900)
const projFiles = readdirSync(join(vault, 'Projekte'))
check(projFiles.some((f) => f.startsWith('Meeting ')), `Notiz aus Vorlage im ausgewählten Ordner: ${projFiles.join(', ')}`)
check((await win.locator('.tab').count()) === 2, 'Zwei Tabs offen')
await win.screenshot({ path: join(shots, '3-vorlage.png') })

// ---------- 5. Harter Absturz direkt nach dem Tippen ----------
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
await sleep(500)
check((await win.locator('.tab').count()) === 2, 'Tabs nach Neustart wiederhergestellt')
await win.screenshot({ path: join(shots, '4-neustart.png') })

// ---------- 7. Suche ----------
await win.keyboard.press('Control+Shift+F')
await win.keyboard.type('freitag')
await sleep(500)
check((await win.locator('.search-hit').count()) === 1, 'Volltextsuche findet Notiz')
await win.screenshot({ path: join(shots, '5-suche.png') })
await win.keyboard.press('Escape')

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
await sleep(1200)
const activePath = await win.evaluate(() => document.querySelector('.tab.active')?.getAttribute('title'))
const assetDir = join(vault, activePath.includes('/') ? activePath.slice(0, activePath.lastIndexOf('/')) : '', '_assets')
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

// ---------- 8. Löschen mit Bestätigung ----------
await win.click('.tree-row:has-text("Meeting Q4")', { button: 'right' })
await win.click('.menu-item:has-text("Löschen")')
await sleep(200)
check((await win.locator('.dialog').count()) === 1, 'Bestätigungsdialog erscheint')
await win.screenshot({ path: join(shots, '6-loeschen.png') })
await win.click('.dialog .btn-danger')
await sleep(800)
check(!existsSync(join(vault, 'Meeting Q4.md')), 'Notiz gelöscht (Papierkorb)')

await app.evaluate(({ app }) => app.exit(0))
console.log(`\n${failed === 0 ? 'ALLE TESTS OK' : failed + ' FEHLER'} – Screenshots: ${shots}\nTestordner: ${testDir}`)
await sleep(500)
killOrphans()
process.exit(failed ? 1 : 0)
