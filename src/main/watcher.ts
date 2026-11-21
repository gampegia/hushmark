// Beobachtet den Notizordner auf Änderungen von aussen (Explorer, Texteditor, OneDrive).
import { watch, type FSWatcher } from 'node:fs'
import { sep } from 'node:path'

export function watchVault(root: string, onChange: (relPaths: string[]) => void): () => void {
  let pending = new Set<string>()
  let timer: NodeJS.Timeout | undefined
  let watcher: FSWatcher | undefined

  try {
    watcher = watch(root, { recursive: true }, (_event, filename) => {
      if (!filename) return
      const rel = filename.toString().split(sep).join('/')
      // Temp-Dateien, Verlauf (.notes) und Vorlagen (.templates) ignorieren
      if (rel.split('/').some((part) => part.startsWith('.'))) return
      pending.add(rel)
      clearTimeout(timer)
      timer = setTimeout(() => {
        const batch = [...pending]
        pending = new Set()
        onChange(batch)
      }, 300)
    })
    watcher.on('error', () => {
      /* z. B. Ordner gelöscht – App läuft weiter */
    })
  } catch {
    /* Beobachten nicht möglich: App funktioniert trotzdem, nur ohne Live-Aktualisierung */
  }

  return () => {
    clearTimeout(timer)
    watcher?.close()
  }
}
