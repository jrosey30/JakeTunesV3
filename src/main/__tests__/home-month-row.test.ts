// The Home's "New Music, Month by Month" row (2026-12-13; Jake: "playlists by release month....i
// dont think they should be in the sidebar but they should be in home"; approved: this year's months
// newest first, Best of at the end, then "Earlier years").
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { monthRow, MONTH_ROW_TITLE } from '../../common/home-month-row.ts'

test('this year newest first; earlier years newest year first, each newest month first', () => {
  const r = monthRow(['2025-11', '2025-12', '2026-01', '2026-03', '2026-12', '2024-06'], 2026)
  assert.deepEqual(r.thisYear, ['2026-12', '2026-03', '2026-01'])
  assert.equal(r.rowYear, '2026')
  assert.deepEqual(r.earlier, [{ year: '2025', months: ['2025-12', '2025-11'] }, { year: '2024', months: ['2024-06'] }])
  assert.equal(MONTH_ROW_TITLE, 'New Music, Month by Month')
})

test('January with nothing yet this year: the row is just last year, so nothing is lost', () => {
  const r = monthRow(['2026-11', '2026-12'], 2027)
  assert.deepEqual(r.thisYear, ['2026-12', '2026-11'])
  assert.equal(r.rowYear, '2026')
  assert.deepEqual(r.earlier, [])
})

test('a month in a later year (an album announced for January) leads the row; nothing is dropped', () => {
  const r = monthRow(['2026-11', '2026-12', '2027-01', '2027-03'], 2026)
  assert.deepEqual(r.thisYear, ['2027-03', '2027-01', '2026-12', '2026-11'])
  assert.deepEqual(r.earlier, [])
  // Only later months so far this January: last year is one tile away, not lost.
  assert.deepEqual(monthRow(['2026-12', '2027-03'], 2027), { rowYear: '2027', thisYear: ['2027-03'], earlier: [{ year: '2026', months: ['2026-12'] }] })
})

test('nothing at all: an empty row', () => {
  assert.deepEqual(monthRow([], 2026), { rowYear: '2026', thisYear: [], earlier: [] })
})
