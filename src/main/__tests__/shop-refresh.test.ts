import assert from 'node:assert/strict'
import test from 'node:test'
import { SHOP_STUCK_MS, shopRefreshCall, type ShopRefreshState } from '../../common/shop-refresh.ts'

const HOUR = 60 * 60 * 1000
const TTL = 3 * HOUR
const NOW = Date.parse('2026-12-09T23:00:00Z')
const base: ShopRefreshState = { now: NOW, builtAt: NOW - HOUR, ver: 15, currentVer: 15, hasLanes: true, ttlMs: TTL, startedAt: null }

test('a list younger than the TTL stays', () => {
  assert.equal(shopRefreshCall(base), 'fresh')
})

test('the Dec 5 list on Dec 9 is rebuilt, with no relaunch and no visit needed', () => {
  assert.equal(shopRefreshCall({ ...base, builtAt: Date.parse('2026-12-05T14:46:00Z') }), 'run')
  assert.equal(shopRefreshCall({ ...base, builtAt: NOW - TTL }), 'run')
})

test('an empty list, or one built by older rules, is rebuilt', () => {
  assert.equal(shopRefreshCall({ ...base, hasLanes: false }), 'run')
  assert.equal(shopRefreshCall({ ...base, builtAt: 0, hasLanes: false }), 'run')
  assert.equal(shopRefreshCall({ ...base, ver: 14 }), 'run')
})

test('a rebuild in progress is waited for, until it has run too long', () => {
  const old = { ...base, builtAt: NOW - 30 * HOUR }
  assert.equal(shopRefreshCall({ ...old, startedAt: NOW - 60_000 }), 'busy')
  assert.equal(shopRefreshCall({ ...old, startedAt: NOW - SHOP_STUCK_MS + 1 }), 'busy')
  assert.equal(shopRefreshCall({ ...old, startedAt: NOW - SHOP_STUCK_MS }), 'stuck')
  assert.equal(shopRefreshCall({ ...old, startedAt: NOW - 4 * 24 * HOUR }), 'stuck')
  // a running rebuild is never doubled, even over a fresh list
  assert.equal(shopRefreshCall({ ...base, startedAt: NOW - 60_000 }), 'busy')
})
