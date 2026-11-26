// Verlauf pro Tab: zurück / vor, Umbenennen und Entfernen von Einträgen.
import { expect, it } from 'vitest'
import { NavHistory } from '../src/renderer/src/nav-history'

it('push / zurück / vor', () => {
  const h = new NavHistory()
  h.push('a.md'); h.push('b.md')                // jetzt auf c.md
  expect(h.peekBack()).toBe('b.md'); h.goBack('c.md')
  expect(h.peekForward()).toBe('c.md'); expect(h.canBack).toBe(true)
  h.goForward('b.md'); expect(h.back).toEqual(['a.md', 'b.md']); expect(h.canForward).toBe(false)
  h.goBack('c.md'); h.push('b.md'); expect(h.canForward).toBe(false) // neuer Weg löscht vorwärts
  h.push('b.md'); expect(h.back.filter((p) => p === 'b.md')).toHaveLength(1)
})
it('rename und drop', () => {
  const h = new NavHistory(); h.push('Work/a.md'); h.push('Workshop/b.md'); h.push('x.md')
  h.rename('Work', 'Job'); expect(h.back).toEqual(['Job/a.md', 'Workshop/b.md', 'x.md'])
  h.drop('x.md'); expect(h.back).toEqual(['Job/a.md', 'Workshop/b.md'])
})
