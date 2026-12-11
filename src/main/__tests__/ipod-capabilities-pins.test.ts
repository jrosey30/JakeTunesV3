/**
 * Every hardware fact, pinned to what the app answered before the facts moved into one
 * registry (common/ipod-capabilities.ts, Brief 270 C). These go through the functions the app
 * calls, so a registry edit that changes an answer for any kind of iPod fails here by name.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ARTWORK_FAMILIES_BY_HARDWARE, artworkFamilyFor, coverModelFor, detectHardware, hardwareForUsb, hardwareName,
  ipodModelDecision, isModdedStorage, modelSupport, needsArtworkAnswer, parseOnboardingRecord, type IpodHardware, type IpodSysInfo,
} from '../../common/ipod-onboarding.ts'
import { pacesWrites } from '../ipod-sync-drop.ts'

const ALL: IpodHardware[] = ['1g', 'mini-1g', 'mini-2g', 'mini', '3g', '4g', 'classic', 'photo', 'video', 'nano-1g', 'nano-2g', 'other', 'unknown']
const sys = (over: Partial<IpodSysInfo>): IpodSysInfo => ({ boardHwName: null, modelNumStr: null, serial: null, firewireGuid: null, firmware: null, ipodFamily: null, ...over } as IpodSysInfo)

test('names: one per kind, as before', () => {
  const want: Record<IpodHardware, string> = {
    '1g': 'iPod (1st generation)', 'mini-1g': 'iPod mini (1st generation)', 'mini-2g': 'iPod mini (2nd generation)', mini: 'iPod mini',
    '3g': 'iPod (3rd generation)', '4g': 'iPod (4th generation)', classic: 'iPod Classic', photo: 'iPod photo', video: 'iPod Video',
    'nano-1g': 'iPod nano (1st generation)', 'nano-2g': 'iPod nano (2nd generation)',
    other: 'a kind of iPod JakeTunes hasn’t synced before', unknown: 'an unknown iPod',
  }
  for (const hw of ALL) assert.equal(hardwareName(hw), want[hw], hw)
})

test('support: which kinds are written to, as before', () => {
  const want: Record<IpodHardware, string> = {
    '1g': 'supported', 'mini-1g': 'supported', 'mini-2g': 'supported', mini: 'supported', '3g': 'supported', 'nano-2g': 'supported', video: 'supported',
    '4g': 'unverified', photo: 'unverified', 'nano-1g': 'unverified', classic: 'unsupported', other: 'unsupported', unknown: 'unidentified',
  }
  for (const hw of ALL) assert.equal(modelSupport(hw), want[hw], hw)
})

test('the drawing and the cover family for each kind, as before', () => {
  const drawing: Record<IpodHardware, string | null> = {
    '1g': null, 'mini-1g': 'mini', 'mini-2g': 'mini', mini: 'mini', '3g': '3g', '4g': null, classic: 'classic',
    photo: null, video: null, 'nano-1g': null, 'nano-2g': null, other: null, unknown: null,
  }
  const family: Record<IpodHardware, string | null> = {
    '1g': 'none', 'mini-1g': 'none', 'mini-2g': 'none', mini: 'none', '3g': 'none', '4g': 'none', classic: 'classic',
    photo: 'photo', video: 'video', 'nano-1g': 'nano-1g', 'nano-2g': 'nano-2g', other: null, unknown: null,
  }
  for (const hw of ALL) {
    assert.equal(coverModelFor(hw), drawing[hw], `drawing ${hw}`)
    assert.equal(artworkFamilyFor(hw), family[hw], `family ${hw}`)
  }
  // The Classic's covers came on 2026-12-10; the other four are as before.
  assert.deepEqual([...ARTWORK_FAMILIES_BY_HARDWARE], ['classic', 'photo', 'video', 'nano-1g', 'nano-2g'])
})

test('the biggest stock disk for each kind, as before', () => {
  const gb: Record<IpodHardware, number | null> = {
    '1g': null, 'mini-1g': 4, 'mini-2g': 6, mini: 6, '3g': 40, '4g': 60, classic: null, photo: 60, video: 80, 'nano-1g': 4, 'nano-2g': 8, other: null, unknown: null,
  }
  for (const hw of ALL) {
    const stock = gb[hw]
    if (stock === null) { assert.equal(isModdedStorage(hw, 5e12), null, hw); continue }
    assert.equal(isModdedStorage(hw, stock * 1.15 * 1e9), false, `${hw} at the line`)
    assert.equal(isModdedStorage(hw, stock * 1.15 * 1e9 + 1), true, `${hw} past the line`)
    assert.equal(isModdedStorage(hw, null), null, hw)
  }
})

test('which kinds get gentler writes, as before', () => {
  const paced = new Set<IpodHardware>(['1g', '3g', '4g', 'mini', 'mini-1g', 'mini-2g'])
  for (const hw of ALL) {
    assert.equal(pacesWrites(hw), paced.has(hw), hw)
    for (const drawn of ['mini', '3g', 'classic', 'default', null] as const) {
      const want = paced.has(hw) || (hw === 'unknown' && (drawn === 'mini' || drawn === '3g'))
      assert.equal(pacesWrites(hw, drawn), want, `${hw} drawn as ${drawn}`)
    }
  }
})

test('USB product ids name the same kinds, as before', () => {
  const want = new Map<number, IpodHardware>([
    [0x1201, '3g'], [0x1203, '4g'], [0x1204, 'photo'], [0x1205, 'mini'], [0x1209, 'video'], [0x120a, 'nano-1g'], [0x1260, 'nano-2g'], [0x1261, 'classic'],
  ])
  for (let id = 0x1200; id <= 0x12ff; id++) assert.equal(hardwareForUsb(id), want.get(id) ?? null, id.toString(16))
  assert.equal(hardwareForUsb(null), null)
  assert.equal(hardwareForUsb(undefined), null)
})

test('board names name the same kinds, as before', () => {
  const want: Array<[string, IpodHardware]> = [
    ['iPod P68 Prod', '1g'], ['ipod p68 prod', '1g'], ['iPod P68', 'other'], ['iPod Q22', 'mini-1g'], ['iPod Q22B', 'mini-2g'], ['ipod q22b', 'mini-2g'],
    ['iPod Q22C', 'other'], ['iPod Q14', '3g'], ['iPod Q14B', '3g'], ['iPod Q21', '4g'], ['iPod Q21A', '4g'], ['iPod X99', 'other'],
  ]
  for (const [board, hw] of want) assert.equal(detectHardware(sys({ boardHwName: board }), null), hw, board)
})

test('model numbers name the same kinds, as before', () => {
  const want: Record<string, IpodHardware> = {}
  const put = (hw: IpodHardware, ...nums: string[]) => { for (const n of nums) want[n] = hw }
  put('mini-1g', '9160', '9434', '9435', '9436', '9437')
  put('mini-2g', '9800', '9801', '9802', '9803', '9804', '9805', '9806', '9807')
  put('3g', '8946', '8948', '8976', '9244', '9245', '9460')
  put('4g', '9268', '9282', '9787')
  put('classic', 'B029', 'B147', 'B145', 'B150', 'B562', 'B565', 'C293', 'C297')
  put('1g', '8513', '8541')
  put('nano-2g', 'A477', 'A426', 'A428', 'A487', 'A489', 'A725', 'A726', 'A497')
  put('video', 'A002', 'A146', 'A003', 'A147', 'A452', 'A444', 'A446', 'A664', 'A448', 'A450')
  put('nano-1g', 'A350', 'A352', 'A004', 'A099', 'A005', 'A107')
  put('photo', 'A079', 'A127', '9829', '9585', '9830', '9586', 'S492')
  for (const [n, hw] of Object.entries(want)) {
    for (const text of [`M${n}`, `P${n}`, n, `M${n}LL/A`, `m${n.toLowerCase()}`]) {
      // The four all-digit groups are matched as written; the lettered ones in either case.
      assert.equal(detectHardware(sys({ modelNumStr: text }), null), hw, text)
    }
  }
  for (const stranger of ['M9433', 'M9438', 'M9808', 'MB030', 'MA478', 'M0000', 'XYZ']) {
    assert.equal(detectHardware(sys({ modelNumStr: stranger }), null), 'other', stranger)
  }
})

test('the order of evidence, as before: board, then model number, then USB, then the family number', () => {
  assert.equal(detectHardware(sys({ boardHwName: 'iPod Q22', modelNumStr: 'MB029' }), { vendor: null, productId: 0x1209, serial: null }), 'mini-1g')
  assert.equal(detectHardware(sys({ modelNumStr: 'MB029' }), { vendor: null, productId: 0x1209, serial: null }), 'classic')
  assert.equal(detectHardware(sys({ ipodFamily: 3 }), { vendor: null, productId: 0x1209, serial: null }), 'video')
  assert.equal(detectHardware(sys({ ipodFamily: 3 }), null), 'mini')
  assert.equal(detectHardware(sys({ ipodFamily: 4 }), null), 'unknown')
  assert.equal(detectHardware(null, { vendor: null, productId: 0x1262, serial: null }), 'other')
  assert.equal(detectHardware(null, null), 'unknown')
})

test('a set-up record keeps any of the thirteen kinds and no other', () => {
  const base = { listId: 'made-up-list-01', name: 'ANIPOD', onboardedAt: '2020-01-01T00:00:00.000Z' }
  for (const hw of ALL) assert.equal(parseOnboardingRecord({ ...base, hardware: hw })?.hardware, hw, hw)
  assert.equal(parseOnboardingRecord({ ...base, hardware: 'nano-3g' })?.hardware, 'unknown')
})

test('the covers question and the Classic stop, as before', () => {
  const usb = (productId: number) => ({ vendor: null, productId, serial: null })
  // Asked only when nothing names a cover family; never of the Classic.
  assert.equal(needsArtworkAnswer({ sysInfo: null, usb: usb(0x1261), artworkFamily: null }), false)
  assert.equal(needsArtworkAnswer({ sysInfo: null, usb: usb(0x1262), artworkFamily: null }), true)
  assert.equal(needsArtworkAnswer({ sysInfo: null, usb: null, artworkFamily: null }), true)
  assert.equal(needsArtworkAnswer({ sysInfo: null, usb: usb(0x1260), artworkFamily: null }), false)
  // A Classic is refused even with a finished sync on its record; another USB-only kind is not.
  const classic = ipodModelDecision({ sysInfo: null, usb: usb(0x1261), provenBySync: true })
  assert.equal(classic.support, 'unsupported')
  assert.equal(classic.refusal, 'JakeTunes can’t sync an iPod Classic yet.')
  const fourth = ipodModelDecision({ sysInfo: null, usb: usb(0x1203), provenBySync: true })
  assert.deepEqual(fourth, { hardware: '4g', support: 'supported', refusal: null })
  assert.equal(ipodModelDecision({ sysInfo: null, usb: usb(0x1203) }).support, 'unverified')
})
