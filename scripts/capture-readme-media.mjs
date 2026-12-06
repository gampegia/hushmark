// Reproducible README media generator for Hushmark.
// Launches the built Electron app in an isolated HUSHMARK_TEST_DIR with a curated German showcase vault,
// captures 1280x800 PNGs and compiles crisp 2-pass ffmpeg GIFs under docs/media/.
// Usage: npm run build && node scripts/capture-readme-media.mjs
import { _electron as electron } from 'playwright-core'
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync, execSync } from 'node:child_process'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'docs', 'media')
mkdirSync(outDir, { recursive: true })

const testDir = mkdtempSync(join(tmpdir(), 'hushmark-readme-'))
const vault = join(testDir, 'vault')
const userData = join(testDir, 'userdata')
const framesDir = join(testDir, 'frames')
mkdirSync(join(vault, 'Inbox'), { recursive: true })
mkdirSync(join(vault, 'Projekte', 'Release 1.4'), { recursive: true })
mkdirSync(join(vault, 'Wissen'), { recursive: true })
mkdirSync(userData, { recursive: true })
mkdirSync(framesDir, { recursive: true })

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const killOrphans = () => {
  try {
    const rootPrefix = root.endsWith(sep) ? root : `${root}${sep}`
    execSync(
      `powershell -NoProfile -Command "Get-Process electron -EA 0 | Where-Object { $_.Path -and ($_.Path.StartsWith($env:HUSHMARK_ROOT, 'OrdinalIgnoreCase') -or $_.Path -like '*hushmark*') } | Stop-Process -Force"`,
      { env: { ...process.env, HUSHMARK_ROOT: rootPrefix }, stdio: 'ignore' }
    )
  } catch {}
}

// ---------- 1. Populate curated showcase vault ----------
writeFileSync(
  join(vault, 'Projekte', 'Release 1.4', 'Architektur.md'),
  `---
id: 01JSHOWCASE000001
title: Architektur & Render-Pipeline
created: 2026-11-12T09:15:00+01:00
updated: 2026-12-05T17:40:00+01:00
schema: 1
---

Lokale Markdown-Dateien bleiben die einzige Wahrheit :white_check_mark: — mit stabiler Laufzeit $\\mathcal{O}(n \\log n)$ für Suche und Indexierung[^roundtrip]. Siehe auch [Wochenfokus](../../Inbox/Wochenfokus.md) für den aktuellen Release-Stand :rocket:.

> [!TIP] Round-Trip-Garantie
> Unberührte Absätze, unbekannte Frontmatter-Felder und Roh-Markdown werden beim Speichern niemals verändert.

\`\`\`mermaid
flowchart LR
  A[Markdown-Datei] --> B[TipTap Editor]
  B --> C[Atomarer Save]
  C --> D[HTML / PDF Export]
\`\`\`

\`\`\`ts
export async function saveSafely(file: string, content: string): Promise<void> {
  const temp = \`\${file}.tmp\`
  await writeAndSync(temp, content)
  await renameAtomic(temp, file)
}
\`\`\`

$$
\\text{Score}(q, d) = \\sum_{t \\in q} \\text{IDF}(t) \\cdot \\frac{f(t, d) \\cdot (k_1 + 1)}{f(t, d) + k_1 \\cdot (1 - b + b \\cdot |d|/\\bar{d})}
$$

| Baustein | Modus | Latenz |
| --- | --- | ---: |
| Autosave | Lokal (fsync) | 500 ms |
| Semantische Suche | Offline DE/EN | < 15 ms |
| Mermaid & KaTeX | Lokal gebündelt | 0 Requests |

[^roundtrip]: Verifiziert durch automatisierte Round-Trip-Tests in \`npm test\`.
`,
  'utf8'
)

writeFileSync(
  join(vault, 'Inbox', 'Allgemein.md'),
  `---
id: 01JSHOWCASE000002
title: Allgemein
dump: global
created: 2026-11-01T08:00:00+01:00
updated: 2026-12-05T16:10:00+01:00
schema: 1
---

- [ ] Reisekostenabrechnung Q4 prüfen
- [ ] Idee für Offline-Backup-Skript notieren
- [ ] Buchtipp: Designing Data-Intensive Applications

## Erledigt

- [x] Neue SSD für lokale Backups eingerichtet
`,
  'utf8'
)

writeFileSync(
  join(vault, 'Inbox', 'Wochenfokus.md'),
  `---
id: 01JSHOWCASE000003
title: Wochenfokus
created: 2026-12-01T08:30:00+01:00
updated: 2026-12-05T14:20:00+01:00
schema: 1
---

## Schwerpunkte

- Finaler Review der [Architektur & Render-Pipeline](../Projekte/Release%201.4/Architektur.md)
- Export-Check für HTML und A4-PDF
- Aufräumen der offenen Punkte in der Projekt-Dump-Liste
`,
  'utf8'
)

writeFileSync(
  join(vault, 'Projekte', 'Release 1.4', 'Dump.md'),
  `---
id: 01JSHOWCASE000004
title: Release 1.4
dump: true
created: 2026-11-18T10:00:00+01:00
updated: 2026-12-05T17:55:00+01:00
schema: 1
---

- [ ] KaTeX-Schriften beim HTML-Export prüfen
- [ ] mermaids svgs im dark mode testen
- [ ] Release Notes für 1.4 schreiben
- [ ] backlinks footer abstand prüfen
- [ ] shortcut übersicht aktualisieren

## Erledigt

- [x] Atomares Speichern mit fsync verifiziert
- [x] Semantische Suche DE/EN getestet
`,
  'utf8'
)

writeFileSync(
  join(vault, 'Projekte', 'Design-System.md'),
  `---
id: 01JSHOWCASE000005
title: Design-System
created: 2026-11-15T11:20:00+01:00
updated: 2026-12-04T19:00:00+01:00
schema: 1
---

Alle Farben und Kontraste kommen aus zentralen CSS-Tokens. Die technische Umsetzung ist in [Architektur & Render-Pipeline](Release%201.4/Architektur.md) beschrieben.
`,
  'utf8'
)

writeFileSync(
  join(vault, 'Wissen', 'Cloud Ausgaben.md'),
  `---
id: 01JSHOWCASE000006
title: Cloud Ausgaben
created: 2026-11-06T14:32:00+01:00
updated: 2026-12-03T15:10:00+01:00
schema: 1
---

# Infrastruktur

Die monatlichen Kosten für Server, Speicher und Hosting im Büro lassen sich durch lokale Offline-Werkzeuge deutlich senken.
`,
  'utf8'
)

writeFileSync(
  join(vault, 'Wissen', 'Lokale Suche.md'),
  `---
id: 01JSHOWCASE000007
title: Lokale Suche
created: 2026-11-20T09:45:00+01:00
updated: 2026-12-04T10:30:00+01:00
schema: 1
---

# Offline-Index

Die semantische Suche findet Konzepte und Ausgaben im Büro auch dann, wenn Suchbegriffe auf Englisch statt Deutsch eingegeben werden — ganz ohne Cloud-Kosten.
`,
  'utf8'
)

writeFileSync(
  join(vault, 'Wissen', 'Fokus-Essay.md'),
  `---
id: 01JSHOWCASE000008
title: Ruhige Werkzeuge
created: 2026-11-28T18:00:00+01:00
updated: 2026-12-05T12:00:00+01:00
schema: 1
---

Gute Schreibwerkzeuge treten in den Hintergrund, sobald der erste Satz entsteht. Keine blinkenden Zähler, keine aufdringlichen Seitenleisten und keine Unterbrechungen.

Im Fokusmodus blendet Hushmark Dateibaum, Tabs und Symbolleiste aus und dämpft alle inaktiven Absätze sanft ab. So bleibt der Blick automatisch bei dem Gedanken, der gerade formuliert wird.

Erst wenn der Text steht, kehren Struktur, Querverweise und Export auf einen einzigen Tastendruck zurück. Alles bleibt lokal auf der Festplatte in klarem, dauerhaft lesbarem Markdown.
`,
  'utf8'
)

writeFileSync(
  join(userData, 'config.json'),
  JSON.stringify(
    {
      vaultPath: vault,
      bounds: { width: 1280, height: 800, maximized: false },
      ui: {
        tabs: [
          'Projekte/Release 1.4/Architektur.md',
          'Projekte/Release 1.4/Dump.md',
          'Wissen/Fokus-Essay.md'
        ],
        active: 'Projekte/Release 1.4/Architektur.md',
        expanded: ['Inbox', 'Projekte', 'Projekte/Release 1.4', 'Wissen'],
        sidebarWidth: 252,
        recent: [],
        recentNotes: [
          { id: '01JSHOWCASE000001', path: 'Projekte/Release 1.4/Architektur.md' },
          { id: '01JSHOWCASE000004', path: 'Projekte/Release 1.4/Dump.md' }
        ],
        favorites: [
          { id: '01JSHOWCASE000001', path: 'Projekte/Release 1.4/Architektur.md' },
          { id: '01JSHOWCASE000002', path: 'Inbox/Allgemein.md' }
        ],
        focusMode: false,
        focusDim: true,
        focusTypewriter: false,
        theme: 'light'
      },
      trayHintShown: true,
      autostartInitialized: true,
      capture: { draft: null, recent: ['Projekte/Release 1.4/Dump.md'] }
    },
    null,
    2
  ),
  'utf8'
)

// ---------- 2. Helpers ----------
const env = { ...process.env, HUSHMARK_TEST_DIR: testDir }
delete env.ELECTRON_RUN_AS_NODE

async function findWindow(app, file) {
  for (let i = 0; i < 200; i++) {
    const hit = app.windows().find((w) => w.url().endsWith(file))
    if (hit) return hit
    await sleep(50)
  }
  throw new Error(`Window ${file} not found`)
}

const waitForFocus = (page, selector) =>
  page.waitForFunction((sel) => !!document.activeElement?.closest(sel), selector)

async function openPalette(page, query = '') {
  await page.waitForSelector('.overlay', { state: 'detached' })
  await page.keyboard.press('Control+Shift+P')
  await waitForFocus(page, '.overlay .palette-input')
  if (query) {
    await page.keyboard.type(query)
    await page.waitForFunction((q) => document.querySelector('.overlay .palette-input')?.value === q, query)
  }
}

async function setTheme(win, mode) {
  const already = await win.evaluate((expected) => {
    const attr = document.documentElement.getAttribute('data-theme')
    return expected === 'dark' ? attr === 'dark' : attr !== 'dark'
  }, mode)
  if (already) return
  const label = mode === 'dark' ? 'Design: Dunkel' : 'Design: Hell'
  await openPalette(win, label)
  await win.waitForSelector(`.palette-row.focus .palette-title:text-is("${label}")`)
  await win.keyboard.press('Enter')
  await win.waitForSelector('.overlay', { state: 'detached' })
  await win.waitForFunction(
    (expected) => {
      const attr = document.documentElement.getAttribute('data-theme')
      return expected === 'dark' ? attr === 'dark' : attr !== 'dark'
    },
    mode
  )
  await sleep(450)
}

async function waitForMermaid(win) {
  await win.waitForSelector('.note-view.active .mermaid-block.mermaid-ready .mermaid-preview svg', { timeout: 10000 })
  await sleep(350)
}

function runFfmpeg(args) {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: 'inherit' })
}

function buildGif(framePaths, outGif, { width = 960, holdSec = 1.25, fadeSec = 0.2, fps = 12, maxColors = 192 } = {}) {
  const inputs = []
  const filterParts = []
  const n = framePaths.length
  const clipLen = holdSec + fadeSec

  for (let i = 0; i < n; i++) {
    inputs.push('-loop', '1', '-t', String(clipLen), '-i', framePaths[i])
    filterParts.push(`[${i}:v]scale=${width}:-1:flags=lanczos,fps=${fps},format=rgba[v${i}]`)
  }

  let prev = 'v0'
  for (let i = 1; i < n; i++) {
    const offset = (holdSec * i).toFixed(3)
    const next = i === n - 1 ? 'vout' : `xf${i}`
    filterParts.push(`[${prev}][v${i}]xfade=transition=fade:duration=${fadeSec}:offset=${offset}[${next}]`)
    prev = next
  }

  const palette = join(framesDir, `${Date.now()}-${Math.random().toString(36).slice(2)}-pal.png`)
  const filterPass1 = `${filterParts.join(';')};[${prev}]palettegen=max_colors=${maxColors}:stats_mode=diff[p]`
  runFfmpeg([...inputs, '-filter_complex', filterPass1, '-map', '[p]', palette])

  const filterPass2 = `${filterParts.join(';')};[${prev}][${n}:v]paletteuse=dither=sierra2_4a:diff_mode=rectangle`
  runFfmpeg([...inputs, '-i', palette, '-filter_complex', filterPass2, '-loop', '0', outGif])
}

// ---------- 3. Launch Electron & Capture ----------
let app
try {
  app = await electron.launch({ args: [root], env, cwd: root })
  const win = await findWindow(app, 'index.html')
  const cap = await findWindow(app, 'capture.html')
  await win.setViewportSize({ width: 1280, height: 800 }).catch(() => {})
  await win.waitForSelector('#tree')
  await sleep(600)

  // Clean showcase polish: anonymize temp vault path in footer & disable OS spellcheck squiggles
  await win.evaluate(() => {
    const vaultBtn = document.querySelector('#vault-btn')
    if (vaultBtn) {
      const span = vaultBtn.querySelector('span:last-child')
      if (span) span.textContent = 'Documents\\Hushmark'
      else vaultBtn.textContent = 'Documents\\Hushmark'
    }
    document.body.spellcheck = false
    for (const el of document.querySelectorAll('[contenteditable], input, textarea')) {
      el.setAttribute('spellcheck', 'false')
    }
  })

  // Explicit Light Mode
  await setTheme(win, 'light')
  await waitForMermaid(win)
  await win.evaluate(() => {
    const scroller = document.querySelector('.note-view.active .editor-scroll')
    if (scroller) scroller.scrollTop = 0
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  })
  await sleep(300)

  const heroLightPath = join(outDir, 'hero-light.png')
  await win.screenshot({ path: heroLightPath })
  console.log('Captured hero-light.png')

  // Frame for workflow GIF: Slash Menu open in Architektur.md
  await win.click('.note-view.active .tiptap > p')
  await waitForFocus(win, '.note-view.active .tiptap')
  await win.keyboard.press('End')
  await win.keyboard.press('Enter')
  await win.keyboard.type('/')
  await win.waitForSelector('.slash-menu')
  await sleep(250)
  const wfSlashPath = join(framesDir, 'wf-slash.png')
  await win.screenshot({ path: wfSlashPath })
  await win.keyboard.press('Escape')
  await win.keyboard.press('Backspace')
  await win.keyboard.press('Backspace')
  await sleep(200)
  console.log('Captured workflow slash frame')

  // Frame for workflow GIF: Command Palette open
  await openPalette(win, 'Export')
  await win.waitForSelector('.palette-row.focus')
  await sleep(200)
  const wfPalettePath = join(framesDir, 'wf-palette.png')
  await win.screenshot({ path: wfPalettePath })
  await win.keyboard.press('Escape')
  await win.waitForSelector('.overlay', { state: 'detached' })
  console.log('Captured workflow palette frame')

  // Feature: Semantic Search (Light)
  await openPalette(win, 'Semantische Suche')
  await win.waitForSelector('.palette-row:has(.palette-title:text-is("Semantische Suche …"))')
  await win.click('.palette-row:has(.palette-title:text-is("Semantische Suche …"))')
  await waitForFocus(win, '.overlay .search-input')
  await win.keyboard.type('expenses in buero')
  await win.waitForSelector('.search-hit .hit-score')
  await sleep(300)
  const semSearchPath = join(outDir, 'feature-search-semantic.png')
  await win.screenshot({ path: semSearchPath })
  await win.keyboard.press('Escape')
  await win.waitForSelector('.overlay', { state: 'detached' })
  console.log('Captured feature-search-semantic.png')

  // Feature: Focus Mode (Light, Ruhige Werkzeuge essay)
  await win.click('.tab:has-text("Ruhige Werkzeuge")')
  await win.waitForFunction(() => document.querySelector('.note-view.active .note-title')?.value === 'Ruhige Werkzeuge')
  await sleep(250)
  await win.click('.note-view.active .tiptap > p:nth-child(2)')
  await waitForFocus(win, '.note-view.active .tiptap')
  await win.keyboard.press('Control+Shift+D')
  await win.waitForSelector('#app.focus-mode.focus-dim')
  await sleep(400)
  const focusModePath = join(outDir, 'feature-focus-mode.png')
  await win.screenshot({ path: focusModePath })
  await win.keyboard.press('Control+Shift+D')
  await win.waitForSelector('#app:not(.focus-mode)')
  await sleep(250)
  console.log('Captured feature-focus-mode.png')

  // Hero Dark Mode (switch back to Architektur.md, explicit Design: Dunkel)
  await win.click('.tab:has-text("Architektur & Render-Pipeline")')
  await win.waitForFunction(
    () => document.querySelector('.note-view.active .note-title')?.value === 'Architektur & Render-Pipeline'
  )
  await setTheme(win, 'dark')
  await waitForMermaid(win)
  await win.evaluate(() => {
    const scroller = document.querySelector('.note-view.active .editor-scroll')
    if (scroller) scroller.scrollTop = 0
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  })
  await sleep(350)
  const heroDarkPath = join(outDir, 'hero-dark.png')
  await win.screenshot({ path: heroDarkPath })
  console.log('Captured hero-dark.png')

  // Switch back to Light Mode for Capture + Dump Tidy flow
  await setTheme(win, 'light')
  await win.click('.tab:has-text("Release 1.4")')
  await win.waitForFunction(() => document.querySelector('.note-view.active .note-title')?.value === 'Release 1.4')
  await sleep(300)

  // Capture base Dump.md screenshot for compositing Quick Capture
  const dumpBasePath = join(framesDir, 'cap-bg.png')
  await win.screenshot({ path: dumpBasePath })

  // Trigger Quick Capture window
  await app.evaluate(({ app }) => app.emit('hushmark-test-capture'))
  await cap.waitForFunction(() => document.activeElement?.id === 'capture-input')
  await cap.keyboard.press('Tab')
  await cap.keyboard.type('Changelog für 1.4 gegenlesen')
  await sleep(250)
  const capRawPath = join(framesDir, 'cap-win.png')
  await cap.screenshot({ path: capRawPath })

  // Composite Quick Capture window centered over softly dimmed main window
  const capCompositePath = join(framesDir, 'cap-1-quick.png')
  runFfmpeg([
    '-i',
    dumpBasePath,
    '-i',
    capRawPath,
    '-filter_complex',
    '[0:v]eq=brightness=-0.12:saturation=0.85[bg];[bg][1:v]overlay=(W-w)/2:(H-h)/2-20',
    capCompositePath
  ])

  // Submit Quick Capture entry into Release 1.4 dump list
  await cap.keyboard.press('Enter')
  await win.waitForFunction(() =>
    document.querySelector('.note-view.active .tiptap')?.textContent?.includes('Changelog für 1.4 gegenlesen')
  )
  await sleep(350)

  // Check one item so it moves cleanly into ## Erledigt
  await win.click('.note-view.active ul[data-type="taskList"] > li:has-text("shortcut übersicht") input[type="checkbox"]')
  await sleep(400)
  const capListPath = join(framesDir, 'cap-2-dump.png')
  await win.screenshot({ path: capListPath })
  console.log('Captured capture + dump list frames')

  // Mock local claude CLI tidy runner and open AI Dump Tidy-Up Diff Modal
  await app.evaluate(({ app }) => {
    app.emit('hushmark-test-tidy-runner', async () => ({
      stdout: [
        '```markdown',
        '## Qualität & Tests',
        '- [ ] KaTeX-Schriften beim HTML-Export prüfen',
        '- [ ] Mermaid-SVGs im Dark Mode testen',
        '- [ ] Backlinks-Footer-Abstand prüfen',
        '',
        '## Release & Doku',
        '- [ ] Release Notes für 1.4 schreiben',
        '- [ ] Changelog für 1.4 gegenlesen',
        '```'
      ].join('\n'),
      stderr: ''
    }))
  })

  await openPalette(win, 'Dump-Liste aufräumen')
  await win.waitForSelector('.palette-row.focus .palette-title:text-is("Dump-Liste aufräumen …")')
  await win.keyboard.press('Enter')
  await win.waitForSelector('.dialog.tidy-modal')
  await sleep(300)

  const dumpTidyPath = join(outDir, 'feature-dump-tidy.png')
  await win.screenshot({ path: dumpTidyPath })
  console.log('Captured feature-dump-tidy.png')

  // Apply tidy-up and capture clean result
  await win.click('.dialog.tidy-modal .tidy-apply')
  await win.waitForSelector('.overlay', { state: 'detached' })
  await win.waitForFunction(() =>
    document.querySelector('.note-view.active .tiptap')?.textContent?.includes('Qualität & Tests')
  )
  await sleep(350)
  const capAppliedPath = join(framesDir, 'cap-4-applied.png')
  await win.screenshot({ path: capAppliedPath })
  console.log('Captured applied tidy list frame')

  await app.evaluate(({ app }) => app.emit('hushmark-test-tidy-runner', null))

  // Feature: Settings modal (Shortcuts tab)
  await win.click('#settings-btn')
  await win.waitForSelector('.dialog.settings-modal')
  await win.click('#settings-tab-shortcuts')
  await win.waitForSelector('#settings-panel-shortcuts:not([hidden]) .settings-kbd-row')
  await sleep(250)
  const settingsPath = join(outDir, 'feature-settings.png')
  await win.screenshot({ path: settingsPath })
  console.log('Captured feature-settings.png')
  await win.keyboard.press('Escape')
  await win.waitForSelector('.overlay', { state: 'detached' })

  // Feature: Opt-in Backup modal (with realistic Synology UNC showcase path)
  await openPalette(win, 'Backup einrichten')
  await win.waitForSelector('.palette-row.focus .palette-title:text-is("Backup einrichten …")')
  await win.keyboard.press('Enter')
  await win.waitForSelector('.dialog.backup-modal')
  await win.check('#backup-enabled')
  await win.fill('#backup-folder', '\\\\SynologyNAS\\Backups\\Hushmark')
  await sleep(250)
  const backupPath = join(outDir, 'feature-backup.png')
  await win.screenshot({ path: backupPath })
  console.log('Captured feature-backup.png')
  await win.keyboard.press('Escape')
  await win.waitForSelector('.overlay', { state: 'detached' })

  // ---------- 4. Build crisp 2-pass ffmpeg GIFs ----------
  buildGif(
    [heroLightPath, wfSlashPath, wfPalettePath, semSearchPath, focusModePath, heroDarkPath],
    join(outDir, 'demo-workflow.gif'),
    { width: 960, holdSec: 1.25, fadeSec: 0.2, fps: 10, maxColors: 160 }
  )
  console.log('Built demo-workflow.gif')

  buildGif(
    [capCompositePath, capListPath, dumpTidyPath, capAppliedPath],
    join(outDir, 'demo-capture-tidy.gif'),
    { width: 960, holdSec: 1.35, fadeSec: 0.2, fps: 10, maxColors: 160 }
  )
  console.log('Built demo-capture-tidy.gif')

  // Print generated sizes
  for (const name of [
    'hero-light.png',
    'hero-dark.png',
    'feature-focus-mode.png',
    'feature-search-semantic.png',
    'feature-dump-tidy.png',
    'feature-settings.png',
    'feature-backup.png',
    'demo-workflow.gif',
    'demo-capture-tidy.gif'
  ]) {
    const p = join(outDir, name)
    if (existsSync(p)) {
      const kb = (statSync(p).size / 1024).toFixed(1)
      console.log(`  ${name.padEnd(28)} ${kb} KB`)
    }
  }
} finally {
  if (app) await app.close().catch(() => {})
  killOrphans()
  rmSync(testDir, { recursive: true, force: true })
}
