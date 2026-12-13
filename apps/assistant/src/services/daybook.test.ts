import { expect, it } from 'vitest'
import { localDay, visibleEntries } from './daybook'

it('uses local days across a year boundary', () => {
  expect(localDay(new Date(2026, 11, 31, 23, 59), 1)).toBe('2027-01-01')
  expect(localDay(new Date(2026, 0, 1, 0, 1))).toBe('2026-01-01')
})

it('carries open work over, keeps tomorrow separate and preserves completion dates', () => {
  const entries = ['2026-12-15', '2026-12-14', '2026-12-13', '2026-12-12'].map((due, id) =>
    ({ due, id: String(id), text: due, doneOn: id === 3 ? '2026-12-14' : null }))
  expect(visibleEntries(entries, '2026-12-14', 'today').map(e => e.id)).toEqual(['2', '1'])
  expect(visibleEntries(entries, '2026-12-14', 'later').map(e => e.id)).toEqual(['0'])
  expect(visibleEntries(entries, '2026-12-15', 'done').map(e => e.id)).toEqual(['3'])
  expect(entries[0].id).toBe('0')
})
