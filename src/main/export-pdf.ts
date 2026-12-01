// Hardened hidden BrowserWindow PDF renderer using Chromium printToPDF.
import { BrowserWindow, session } from 'electron'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export interface ExportPdfOptions {
  timeoutMs?: number
  displayHeaderFooter?: boolean
  generateDocumentOutline?: boolean
}

const PDF_PARTITION = 'hushmark-pdf-export'
const LOAD_TIMEOUT_MS = 15_000
const FONT_SETTLE_MS = 50
const FOOTER_TEMPLATE =
  '<div style="width:100%;font-family:Segoe UI,system-ui,sans-serif;font-size:8.5px;color:#6b6f76;text-align:right;padding:0 18mm 6mm 18mm;box-sizing:border-box;"><span class="pageNumber"></span> / <span class="totalPages"></span></div>'

function isSameFileUrl(url: string, targetPath: string): boolean {
  if (!url.startsWith('file:')) return false
  try {
    const filePath = fileURLToPath(url)
    return process.platform === 'win32'
      ? filePath.toLowerCase() === targetPath.toLowerCase()
      : filePath === targetPath
  } catch {
    return false
  }
}

export async function exportHtmlToPdf(html: string, opts: ExportPdfOptions = {}): Promise<Buffer> {
  const timeoutMs = opts.timeoutMs ?? LOAD_TIMEOUT_MS
  const displayHeaderFooter = opts.displayHeaderFooter === true
  const tmpDir = realpathSync(mkdtempSync(join(tmpdir(), 'hushmark-export-')))
  const tmpHtml = join(tmpDir, 'note.html')
  writeFileSync(tmpHtml, html, 'utf8')

  const exportSession = session.fromPartition(PDF_PARTITION, { cache: false })
  exportSession.webRequest.onBeforeRequest((details, callback) => {
    const allowed = details.url.startsWith('data:') || isSameFileUrl(details.url, tmpHtml)
    callback(allowed ? {} : { cancel: true })
  })

  let w: BrowserWindow | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    w = new BrowserWindow({
      show: false,
      skipTaskbar: true,
      width: 794,
      height: 1123,
      backgroundColor: '#ffffff',
      webPreferences: {
        session: exportSession,
        javascript: false,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webgl: false,
        plugins: false,
        spellcheck: false
      }
    })

    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    w.webContents.on('will-navigate', (e, url) => {
      if (!isSameFileUrl(url, tmpHtml)) e.preventDefault()
    })

    await Promise.race([
      w.loadFile(tmpHtml),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Zeitüberschreitung beim Laden der Export-Vorschau')), timeoutMs)
      })
    ])
    if (timer) {
      clearTimeout(timer)
      timer = undefined
    }

    // Brief settle so base64 WOFF2 fonts finish decoding before Chromium prints.
    await new Promise((r) => setTimeout(r, FONT_SETTLE_MS))

    const pdf = await w.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
      ...(displayHeaderFooter
        ? {
            displayHeaderFooter: true,
            headerTemplate: '<span></span>',
            footerTemplate: FOOTER_TEMPLATE
          }
        : {}),
      ...(opts.generateDocumentOutline ? { generateDocumentOutline: true } : {})
    })
    return Buffer.from(pdf)
  } finally {
    if (timer) clearTimeout(timer)
    exportSession.webRequest.onBeforeRequest(null)
    if (w && !w.isDestroyed()) w.destroy()
    rmSync(tmpDir, { recursive: true, force: true })
  }
}
