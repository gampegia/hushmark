// Navigationsverlauf eines Tabs (zurück / vor). Nur im Speicher, wird nicht über Neustarts gemerkt.
import { mapPath } from '../../shared/link-rewrite'

export class NavHistory {
  readonly back: string[] = []
  readonly forward: string[] = []

  get canBack(): boolean {
    return this.back.length > 0
  }

  get canForward(): boolean {
    return this.forward.length > 0
  }

  peekBack(): string | null {
    return this.back[this.back.length - 1] ?? null
  }

  peekForward(): string | null {
    return this.forward[this.forward.length - 1] ?? null
  }

  /** Neuer Weg: aktuelle Notiz kommt nach "zurück", "vor" verfällt */
  push(current: string): void {
    if (this.peekBack() !== current) this.back.push(current)
    this.forward.length = 0
  }

  goBack(current: string): void {
    if (!this.back.length) return
    this.back.pop()
    this.forward.push(current)
  }

  goForward(current: string): void {
    if (!this.forward.length) return
    this.forward.pop()
    this.back.push(current)
  }

  /** Notiz oder Ordner wurde umbenannt/verschoben: alle Einträge anpassen */
  rename(oldPath: string, newPath: string): void {
    const moves = [{ from: oldPath, to: newPath }]
    for (const list of [this.back, this.forward]) list.forEach((p, i) => (list[i] = mapPath(p, moves)))
  }

  /** Notiz gibt es nicht mehr: alle Einträge entfernen */
  drop(path: string): void {
    for (const list of [this.back, this.forward]) {
      for (let i = list.length - 1; i >= 0; i--) if (list[i] === path) list.splice(i, 1)
    }
  }
}
