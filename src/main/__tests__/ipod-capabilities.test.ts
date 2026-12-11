/** The table of what each kind of iPod is (common/ipod-capabilities.ts), held to itself. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  COLOUR_COVER_FAMILIES, IPOD_CAPABILITIES, IPOD_HARDWARE_KINDS, drawingPacesWrites, hardwareForBoard, hardwareForModelNumber,
  hardwareForSysInfoFamily, hardwareForUsb, ipodCapabilities, songListRequirementUnmet,
} from '../../common/ipod-capabilities.ts'
import { IPOD_MODELS } from '../../common/ipod-covers.ts'

test('thirteen kinds, each with a name and a support value', () => {
  assert.equal(IPOD_HARDWARE_KINDS.length, 13)
  assert.equal(new Set(IPOD_HARDWARE_KINDS.map((hw) => ipodCapabilities(hw).name)).size, 13)
  for (const hw of IPOD_HARDWARE_KINDS) assert.ok(['supported', 'unverified', 'unsupported', 'unidentified'].includes(ipodCapabilities(hw).support), hw)
})

test('a USB id names one kind only', () => {
  const ids = IPOD_HARDWARE_KINDS.flatMap((hw) => ipodCapabilities(hw).recognisedBy.usbProductIds.map((id) => [id, hw] as const))
  assert.equal(new Set(ids.map(([id]) => id)).size, ids.length)
  for (const [id, hw] of ids) assert.equal(hardwareForUsb(id), hw)
  assert.equal(hardwareForUsb(0x1262), null)
})

test('no board name or model number is claimed by two kinds', () => {
  const boards = ['ipod p68 prod', 'ipod q22', 'ipod q22b', 'ipod q14', 'ipod q21']
  for (const b of boards) {
    assert.equal(IPOD_HARDWARE_KINDS.filter((hw) => ipodCapabilities(hw).recognisedBy.boards.some((re) => re.test(b))).length, 1, b)
    assert.ok(hardwareForBoard(b))
  }
  // Every four-character start a model number can have: at most one kind answers.
  const chars = '0123456789ABCS'
  for (const a of chars) for (const b of chars) for (const c of chars) for (const d of chars) {
    const num = a + b + c + d
    const claims = IPOD_HARDWARE_KINDS.filter((hw) => ipodCapabilities(hw).recognisedBy.modelNumbers.some((re) => re.test(num)))
    assert.ok(claims.length <= 1, `${num}: ${claims.join(', ')}`)
    assert.equal(hardwareForModelNumber(num), claims[0] ?? null)
  }
})

test('the family number names a mini and nothing else', () => {
  assert.equal(hardwareForSysInfoFamily(3), 'mini')
  for (const n of [0, 1, 2, 4, 5, null, undefined]) assert.equal(hardwareForSysInfoFamily(n), null)
})

test('the kinds nothing recognises carry no way to be recognised', () => {
  for (const hw of ['other', 'unknown'] as const) {
    const by = ipodCapabilities(hw).recognisedBy
    assert.deepEqual([by.boards.length, by.modelNumbers.length, by.usbProductIds.length, by.sysInfoFamily], [0, 0, 0, undefined])
  }
})

test('a colour family is the kind’s own key, and the list of them comes from the table', () => {
  for (const hw of IPOD_HARDWARE_KINDS) {
    const f = ipodCapabilities(hw).coverFamily
    if (f !== null && f !== 'none') assert.equal(f, hw)
  }
  assert.deepEqual([...COLOUR_COVER_FAMILIES], ['classic', 'photo', 'video', 'nano-1g', 'nano-2g'])
})

test('the Classic’s song list must be signed, and JakeTunes can’t yet', () => {
  assert.deepEqual(IPOD_CAPABILITIES.classic.database.songListSignature, { scheme: 'hash58', implemented: false })
  assert.equal(IPOD_CAPABILITIES.classic.support, 'unsupported')
  assert.deepEqual(IPOD_HARDWARE_KINDS.filter(songListRequirementUnmet), ['classic'])
})

test('a kind that syncs today asks nothing of the song list', () => {
  for (const hw of IPOD_HARDWARE_KINDS) {
    const c = ipodCapabilities(hw)
    if (c.support === 'supported') assert.equal(c.database.songListSignature, 'none', hw)
    // A requirement JakeTunes can't meet is never on a kind it writes to.
    if (songListRequirementUnmet(hw)) assert.equal(c.support, 'unsupported', hw)
  }
})

test('a drawing stands for paced writes only when every kind that wears it paces', () => {
  const want: Record<string, boolean> = { mini: true, '3g': true, classic: false, default: false }
  for (const m of IPOD_MODELS) assert.equal(drawingPacesWrites(m), want[m], m)
  assert.equal(drawingPacesWrites(null), false)
  assert.equal(drawingPacesWrites(undefined), false)
})

test('the firmware facts sit on the kinds they were measured on', () => {
  const known = IPOD_HARDWARE_KINDS.filter((hw) => ipodCapabilities(hw).firmware.known)
  assert.deepEqual(known, ['mini-1g', 'mini-2g', 'mini'])
  assert.deepEqual(IPOD_HARDWARE_KINDS.filter((hw) => ipodCapabilities(hw).firmware.losslessFrom), ['3g'])
})

test('a song list is called unsigned only for a kind a sync has proven; a kind this build does not know reads as unknown', () => {
  for (const hw of IPOD_HARDWARE_KINDS) {
    const c = ipodCapabilities(hw)
    if (c.database.songListSignature === 'none') assert.equal(c.support, 'supported', hw)
  }
  assert.equal(ipodCapabilities('nano-9g' as never), ipodCapabilities('unknown'))
})
