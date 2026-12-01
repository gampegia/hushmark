// Shared German timestamp formatting for note headers in the editor and exported documents.

function fmtDate(iso: string): { date: string; time: string } | null {
  const d = new Date(iso)
  if (isNaN(d.getTime())) return null
  const p = (n: number) => String(n).padStart(2, '0')
  return {
    date: `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`,
    time: `${p(d.getHours())}:${p(d.getMinutes())}`
  }
}

export function formatMeta(created: string, updated: string): string {
  const c = fmtDate(created)
  const u = fmtDate(updated)
  if (!c) return ''
  let s = `${c.date}, ${c.time}`
  if (u && Math.abs(new Date(updated).getTime() - new Date(created).getTime()) > 60_000) {
    s += ` · geändert ${u.date === c.date ? u.time : `${u.date}, ${u.time}`}`
  }
  return s
}
