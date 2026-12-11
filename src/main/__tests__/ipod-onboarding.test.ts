/** Setting up a new iPod — the rules (common/ipod-onboarding.ts): facts in, the next step or a refusal out. */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  QUICK_TEST_BYTES, STABLE_READS_NEEDED, bpmLine, healthSyncRefusal, looksLikeOriginal, onboardingActionRefusal, buildOnboardingRecord, cardTestPlan, compareFirmware, confirmationMatches,
  confirmationPhrase, coverMismatch, detectHardware, deviceSerial, firmwareFromBuildId, firstSyncEstimate, ipodHealthCheck,
  isModdedStorage, onboardedLine, onboardingChecks, onboardingStep, onboardingWriteRefusal, parseOnboardingDoc, parseSysInfo,
  recordForWipedIpod, suggestedIpodName, syncHardwareRefusal, UNNAMED_IPOD_LINE, UNSUPPORTED_IPOD_LINE, ipodModelDecision, modelSupport,
  ARTWORK_FAMILIES_BY_HARDWARE, artworkFamilyFor, coverModelFor, hardwareForUsb, hardwareName, isIdentifiable, needsArtworkAnswer,
  type IpodDeviceFacts, type IpodOnboardingRecord, type OnboardingInput, type OnboardingProgress, type OnboardingTarget,
} from '../../common/ipod-onboarding.ts'
import type { IpodDeviceMarker } from '../../common/ipod-identity.ts'
import { readFileSync } from 'node:fs'
import { resolve as resolvePath } from 'node:path'

// SysInfo as Jake's own two minis report it (the board, model and software lines), and a 3rd generation.
const SYS_MINI_2G = 'BoardHwName: iPod Q22B\npszSerialNumber: JQ5123ABCDE\nModelNumStr: M9803\nFirewireGuid: 0x000A27001234ABCD\nvisibleBuildID: 0x01418000 (1.4.1)\niPodFamily: 3\nupdaterFamily: 7\n'
const SYS_MINI_1G = 'BoardHwName: iPod Q22\nModelNumStr: P9160\nvisibleBuildID: 0x01418000 (1.4.1)\niPodFamily: 3\n'
// Jake's 2001 1st-generation iPod (10 GB, M8541), its SysInfo as captured on 2026-12-04, line for
// line (the serial is a stand-in). Its keys are spelled its own way, and it has no ModelNumStr,
// visibleBuildID or iPodFamily line.
const SYS_1G = 'pszBoardHwName: iPod P68 Prod\npszSerialNumber: GQ00000TEST\npu8FirewireGuid: 0x001839C4\nbuildID: 0x01508000 (1.5)\nboardHwRev: 0x00000000 (0.0 0)\nboardHwSwInterfaceRev: 0x00010000 (0.0.1 0)\nbootLoaderImageRev: 0x00010000 (0.0.1 0)\ndiskModeImageRev: 0x00000000 (0.0 0)\ndiagImageRev: 0x00000000 (0.0 0)\nosImageRev: 0x00000000 (0.0 0)\noemv: 0x00000001\n\n\n\n'
const SYS_3G = 'BoardHwName: iPod Q14\npszSerialNumber: JQ3456ZZZZZ\nModelNumStr: M9245\nFirewireGuid: 0x000A270000001111\nvisibleBuildID: 0x02308000 (2.3)\niPodFamily: 2\n'

const GB = 1e9
const EIGHTIES = '5e7f7a64-f770-48bd-a3dc-58bca2a6b716'
const Y2K = '842f4c4f-14f2-45b4-9c5d-32c1295604da'
const BANDCAMP = 'a7f82840-2f4a-4efc-9707-28fc08b7a8f3'

function facts(over: Partial<IpodDeviceFacts> = {}): IpodDeviceFacts {
  return {
    driveId: 'A1B2C3D4-0000-1111-2222-333344445555|249500000000', volumeLabel: 'IPOD', fs: 'fat32', totalBytes: 249.5 * GB, freeBytes: 249 * GB,
    sysInfo: parseSysInfo(SYS_MINI_2G), usb: { vendor: 'Apple Inc.', productId: 0x1205, serial: '000A27001234ABCD' },
    marker: null, catalog: { present: false, readable: false, songs: null }, musicFiles: 0, firmwareFiles: true, rockbox: false,
    stable: { tried: STABLE_READS_NEEDED, ok: STABLE_READS_NEEDED }, writeTest: { ok: true, bytes: QUICK_TEST_BYTES },
    otherIpods: 0, syncInFlight: false, role: 'hub', ...over,
  }
}
const list = (over: Partial<Extract<OnboardingTarget, { kind: 'list' }>> = {}): OnboardingTarget =>
  ({ kind: 'list', listId: EIGHTIES, listName: "1980's", songs: 193, bytes: 6 * GB, model: '3g', color: null, ...over })
const noProgress: OnboardingProgress = { firstSync: null, listSongs: null, playlists: 'not-built-yet', bpm: null }
const input = (over: Partial<OnboardingInput> = {}): OnboardingInput =>
  ({ facts: facts(), target: null, name: null, typed: null, records: [], progress: noProgress, ...over })
const marker = (over: Partial<IpodDeviceMarker> = {}): IpodDeviceMarker =>
  ({ version: 1, id: EIGHTIES, name: "1980's", color: null, purpose: null, primary: false, createdAt: '2026-11-20T15:00:00.000Z', ...over })
const record = (over: Partial<IpodOnboardingRecord> = {}): IpodOnboardingRecord => ({
  ...buildOnboardingRecord({ listId: EIGHTIES, name: "1980's", facts: facts(), now: '2026-11-20T15:00:00.000Z' }), ...over,
  // A record's USB serial is its `serial` when that came over USB: a test that changes one means both.
  ...(over.serial !== undefined && over.usbSerial === undefined ? { usbSerial: (over.serialSource ?? 'usb') === 'usb' ? over.serial : null } : {}),
})

describe('which iPod is this', () => {
  test('SysInfo of the red mini, the Original and a 3rd generation', () => {
    const red = parseSysInfo(SYS_MINI_2G)
    assert.equal(red.boardHwName, 'iPod Q22B')
    assert.equal(red.firmware, '1.4.1')
    assert.equal(detectHardware(red, null), 'mini-2g')
    assert.equal(detectHardware(parseSysInfo(SYS_MINI_1G), null), 'mini-1g')
    assert.equal(detectHardware(parseSysInfo(SYS_3G), null), '3g')
    assert.equal(parseSysInfo(SYS_3G).firmware, '2.3')
  })
  test('no SysInfo: the USB product says mini, 3rd generation or Classic; nothing at all is unknown', () => {
    assert.equal(detectHardware(null, { vendor: null, productId: 0x1205, serial: null }), 'mini')
    assert.equal(detectHardware(null, { vendor: null, productId: 0x1201, serial: null }), '3g')
    assert.equal(detectHardware(null, { vendor: null, productId: 0x1261, serial: null }), 'classic')
    assert.equal(detectHardware(parseSysInfo(''), null), 'unknown')
    assert.equal(detectHardware(parseSysInfo('ModelNumStr: MZZZZ\n'), null), 'other')
  })
  test('a model number alone is enough, engraved (P) or not', () => {
    assert.equal(detectHardware(parseSysInfo('ModelNumStr: P9160'), null), 'mini-1g')
    assert.equal(detectHardware(parseSysInfo('ModelNumStr: M8976'), null), '3g')
    assert.equal(detectHardware(parseSysInfo('ModelNumStr: MC297'), null), 'classic')
  })
  test('software version from the build id, with or without the words', () => {
    assert.equal(firmwareFromBuildId('0x01418000 (1.4.1)'), '1.4.1')
    assert.equal(firmwareFromBuildId('0x01418000'), '1.4.1')
    assert.equal(firmwareFromBuildId('0x02308000'), '2.3')
    assert.equal(firmwareFromBuildId('junk'), null)
    assert.equal(compareFirmware('2.1', '2.2'), -1)
    assert.equal(compareFirmware('2.3', '2.2'), 1)
    assert.equal(compareFirmware('1.4.1', '1.4.1'), 0)
    assert.equal(compareFirmware(null, '2.2'), null)
  })
  test('a 249.5 GB card in a mini is a replacement card; 4 GB is stock; an unknown model says nothing', () => {
    assert.equal(isModdedStorage('mini-2g', 249.5 * GB), true)
    assert.equal(isModdedStorage('mini-1g', 4 * GB), false)
    assert.equal(isModdedStorage('3g', 40 * GB), false)
    assert.equal(isModdedStorage('unknown', 249.5 * GB), null)
  })
  test('the body is known by its USB serial; the card’s SysInfo only when there is no other', () => {
    assert.deepEqual(deviceSerial(facts()), { serial: '000A27001234ABCD', source: 'usb' })
    assert.deepEqual(deviceSerial(facts({ usb: null })), { serial: '000A27001234ABCD', source: 'card' })
    assert.equal(deviceSerial(facts({ usb: null, sysInfo: null })), null)
  })
})

// 2026-12-04: the 2001 iPod mounted over FireWire and was refused as "doesn't look like an iPod":
// the parser read only its serial (its keys are pszBoardHwName and buildID), there is no USB id
// over FireWire, and its drive had no song database or iTunes files yet.
describe('the 1st-generation iPod (2001)', () => {
  const gen1 = (over: Partial<IpodDeviceFacts> = {}) => facts({
    volumeLabel: 'iPod', fs: 'hfs', totalBytes: 9_966_411_776, freeBytes: 9_927_892_992,
    sysInfo: parseSysInfo(SYS_1G), usb: null, firmwareFiles: false, ...over,
  })
  test('its own key spellings are read; the short FireWire line is not taken as an id', () => {
    const sys = parseSysInfo(SYS_1G)
    assert.equal(sys.boardHwName, 'iPod P68 Prod')
    assert.equal(sys.firmware, '1.5')
    assert.equal(sys.serial, 'GQ00000TEST')
    assert.equal(sys.modelNumStr, null)
    assert.equal(sys.ipodFamily, null)
    assert.equal(sys.firewireGuid, null, '"pu8FirewireGuid: 0x001839C4" is 4 bytes: it must not become the identity')
    assert.deepEqual(deviceSerial(gen1()), { serial: 'GQ00000TEST', source: 'card' })
  })
  test('the usual spellings still win where both are there', () => {
    const both = parseSysInfo('BoardHwName: iPod Q22B\npszBoardHwName: iPod P68 Prod\nvisibleBuildID: 0x01418000 (1.4.1)\nbuildID: 0x01508000 (1.5)\n')
    assert.equal(both.boardHwName, 'iPod Q22B')
    assert.equal(both.firmware, '1.4.1')
  })
  test('it is a 1st-generation iPod, named so, with no colour screen and no drawing', () => {
    assert.equal(detectHardware(parseSysInfo(SYS_1G), null), '1g')
    assert.equal(hardwareName('1g'), 'iPod (1st generation)')
    assert.equal(artworkFamilyFor('1g'), 'none')
    assert.equal(coverModelFor('1g'), null)
    assert.equal(needsArtworkAnswer(gen1()), false, 'no "Which iPod is this?" question: it has no colour screen')
  })
  test('it is identifiable, so set-up is not refused', () => {
    assert.equal(isIdentifiable(gen1()), true)
    const s = onboardingStep(input({ facts: gen1() }))
    assert.notEqual(s.step === 'refused' && s.why, 'cannot-identify')
    assert.equal(s.step, 'choose-list')
    // Before the parser read its spellings: hardware unknown, and the refusal Jake saw.
    const before = gen1({ sysInfo: parseSysInfo('pszSerialNumber: GQ00000TEST\n') })
    assert.equal(isIdentifiable(before), false)
  })
  test('the model check names it and says it is new to JakeTunes', () => {
    const model = onboardingChecks(gen1(), null).find((c) => c.id === 'model')
    assert.deepEqual(model, { id: 'model', status: 'warn', line: 'This is iPod (1st generation). JakeTunes has only synced minis so far.' })
    const fw = onboardingChecks(gen1(), null).find((c) => c.id === 'firmware')
    assert.deepEqual(fw, { id: 'firmware', status: 'ok', line: 'Software 1.5.' })
  })
  test('a record of it keeps its hardware through the disk and the wire', () => {
    const rec = buildOnboardingRecord({ listId: EIGHTIES, name: 'iPod', facts: gen1(), now: '2026-12-04T15:00:00.000Z' })
    assert.equal(rec.hardware, '1g')
    const back = parseOnboardingDoc(JSON.parse(JSON.stringify({ version: 1, devices: [rec] })))
    assert.equal(back[0]?.hardware, '1g')
    assert.equal(back[0]?.firmware, '1.5')
  })
})

describe('refusals: nothing is written, and it says so', () => {
  test('homemini’s and workmini’s apps never set up an iPod', () => {
    const s = onboardingStep(input({ facts: facts({ role: 'replica' }) }))
    assert.equal(s.step, 'refused')
    assert.equal(s.step === 'refused' && s.why, 'not-the-hub')
  })
  test('no iPod, two iPods, a sync running', () => {
    assert.equal((onboardingStep(input({ facts: null })) as { why: string }).why, 'no-ipod')
    const two = onboardingStep(input({ facts: facts({ otherIpods: 1 }) }))
    assert.equal(two.step === 'refused' && two.why, 'two-ipods')
    // A pure refusal: the step never reaches a write. The line says what to do, not that nothing changed.
    assert.equal(two.step === 'refused' ? two.line : '', 'Two iPods are plugged in. Unplug one.')
    assert.doesNotMatch(two.step === 'refused' ? two.line : '', /Nothing on it was changed/)
    assert.equal((onboardingStep(input({ facts: facts({ syncInFlight: true, sameDrive: true }) })) as { why: string }).why, 'sync-running')
  })
  test('the Original is never set up as anything else, whatever list is picked', () => {
    const original = marker({ id: 'original-1a2b3c4d', name: 'Original', primary: true })
    for (const target of [null, list(), { kind: 'new' } as OnboardingTarget]) {
      const s = onboardingStep(input({ facts: facts({ marker: original }), target, typed: "replace 1980's" }))
      assert.equal(s.step === 'refused' && s.why, 'the-original')
    }
  })
  test('a drive that gives no sign of being an iPod is refused', () => {
    const blank = facts({ sysInfo: null, usb: null, firmwareFiles: false })
    const s = onboardingStep(input({ facts: blank, target: list() }))
    assert.equal(s.step === 'refused' && s.why, 'cannot-identify')
    // The files Apple's software leaves on a formatted card are sign enough.
    assert.equal(onboardingStep(input({ facts: { ...blank, firmwareFiles: true } })).step, 'choose-list')
  })
})

describe('the steps, in order', () => {
  test('a new iPod: which list is this?', () => {
    const s = onboardingStep(input())
    assert.equal(s.step, 'choose-list')
    assert.equal(s.step === 'choose-list' && s.suggestListId, null)
  })
  test('the list is Jake’s pick, never the model’s: a 3rd generation takes the list drawn as a mini, and the picture is offered', () => {
    const third = facts({ sysInfo: parseSysInfo(SYS_3G), usb: null, totalBytes: 40 * GB, freeBytes: 39 * GB })
    const y2k = list({ listId: Y2K, listName: 'Y2K', model: 'mini', songs: 352, bytes: 11 * GB })
    assert.equal(onboardingStep(input({ facts: third, target: y2k })).step, 'prepare')
    const offer = coverMismatch(y2k, third)
    assert.equal(offer?.model, '3g')
    assert.equal(offer?.line, 'Change the picture to match this iPod')
    // The 1980's list is saved as a 3rd generation: on a 3rd generation there is nothing to offer.
    assert.equal(coverMismatch(list(), third), null)
    // A mini taking a list with no picture yet.
    assert.equal(coverMismatch(list({ model: 'default' }), facts())?.model, 'mini')
  })
  test('the two checks that write or wait run before anything else', () => {
    const s = onboardingStep(input({ facts: facts({ stable: null, writeTest: null }), target: list() }))
    assert.equal(s.step, 'checks')
    assert.equal(s.step === 'checks' && s.blocked, false)
  })
  test('an empty mini with every check passed goes straight to set-up: no confirmation is asked', () => {
    const s = onboardingStep(input({ target: list() }))
    assert.equal(s.step, 'prepare')
    assert.equal(s.step === 'prepare' && s.name, '80sPod')
    // The steps say the name it gets and the list it carries; nothing else.
    assert.deepEqual(s.step === 'prepare' && s.actions, ['Name it 80sPod.', 'Put the songs from 1980\'s on it at its first sync.'])
  })
  test('the iPod gets a short name in punkPod’s pattern; the list keeps its own; Jake can type another', () => {
    assert.equal(suggestedIpodName('Indie Sleeze'), 'sleezePod')
    assert.equal(suggestedIpodName('Best of Bandcamp'), 'campPod')
    assert.equal(suggestedIpodName('Y2K'), 'y2kPod')
    assert.equal(suggestedIpodName("1980's"), '80sPod')
    assert.equal(suggestedIpodName('1990’s'), '90sPod')
    assert.equal(suggestedIpodName('Totally 80s'), '80sPod')
    assert.equal(suggestedIpodName('Groovy Rave'), 'Groovy Rave')
    assert.equal(suggestedIpodName('A Name That Is Far Too Long'), null)
    const bandcamp = list({ listId: BANDCAMP, listName: 'Best of Bandcamp', songs: 888, bytes: 30 * GB, model: 'mini' })
    const auto = onboardingStep(input({ target: bandcamp }))
    assert.equal(auto.step === 'prepare' && auto.name, 'campPod')
    assert.ok(auto.step === 'prepare' && auto.actions.includes('Name it campPod.'))
    assert.ok(auto.step === 'prepare' && auto.actions.includes('Put the songs from Best of Bandcamp on it at its first sync.'))
    assert.equal((onboardingStep(input({ target: bandcamp, name: 'Bandcamp' })) as { name: string }).name, 'Bandcamp')
    const bad = onboardingStep(input({ target: bandcamp, name: 'Best of Bandcamp' }))
    assert.equal(bad.step === 'name' ? bad.line : '', 'Too long: 11 letters at most.')
    // Nothing to suggest: he is asked.
    const ask = onboardingStep(input({ target: list({ listName: 'A Name That Is Far Too Long' }) }))
    assert.equal(ask.step === 'name' ? ask.line : '', 'Name the iPod (up to 11 letters).')
    assert.equal(onboardingStep(input({ target: { kind: 'new' } })).step, 'name')
  })
  test('songs already on it: the confirmation shows what is there and the typed words name what is REPLACED', () => {
    const used = facts({ volumeLabel: 'JT RED', catalog: { present: true, readable: true, songs: 10727, name: 'JakeTunes Red', artists: ['Geese', 'The Strokes', 'Blink-182'] }, musicFiles: 10727 })
    const base = { facts: used, target: list() }
    const ask = onboardingStep(input(base))
    assert.equal(ask.step, 'confirm')
    assert.equal(ask.step === 'confirm' && ask.phrase, 'replace JakeTunes Red', 'not the new name (80sPod): the name of what goes')
    assert.deepEqual(ask.step === 'confirm' && ask.onIt, ['It’s called “JakeTunes Red”.', '10,727 songs on it.', 'Mostly: Geese, The Strokes, Blink-182.'])
    assert.equal(ask.step === 'confirm' ? ask.why[0] : '', 'The 10,727 songs on it will be replaced.')
    for (const typed of ['', 'yes', 'replace', 'Replace JakeTunes Red', 'replace 80sPod', "replace 1980's", 'replace jaketunes red']) {
      assert.equal(onboardingStep(input({ ...base, typed })).step, 'confirm', typed)
    }
    assert.equal(onboardingStep(input({ ...base, typed: 'replace JakeTunes Red' })).step, 'prepare')
    assert.equal(confirmationMatches('JakeTunes Red', ' replace  JakeTunes Red '), true)
    assert.equal(confirmationPhrase(' punk  Pod '), 'replace punk Pod')
    // No name in its database: the drive's name stands in.
    const nameless = onboardingStep(input({ facts: { ...used, catalog: { present: true, readable: true, songs: 12 } }, target: list() }))
    assert.equal(nameless.step === 'confirm' && nameless.phrase, 'replace JT RED')
  })
  test('song files with no database, and a database that can’t be read, both need the confirmation', () => {
    const loose = onboardingStep(input({ facts: facts({ musicFiles: 12 }), target: list() }))
    assert.equal(loose.step, 'confirm')
    assert.equal(loose.step === 'confirm' ? loose.why[0] : '', 'The 12 songs on it will be replaced.')
    assert.deepEqual(loose.step === 'confirm' && loose.onIt, ['12 songs on it.'])
    const torn = onboardingStep(input({ facts: facts({ catalog: { present: true, readable: false, songs: null } }), target: list() }))
    assert.equal(torn.step, 'confirm')
    assert.deepEqual(torn.step === 'confirm' && torn.why, ['What’s on it will be replaced.'])
    assert.ok(torn.step === 'confirm' && torn.onIt.includes('Its songs can’t be read.'))
  })
  test('a list that already has an iPod: taking it for another one names the iPod that loses it', () => {
    const other = record({ serial: 'FFFF000011112222', name: 'Eighties' })
    const s = onboardingStep(input({ target: list(), records: [other] }))
    assert.equal(s.step, 'confirm')
    assert.equal(s.step === 'confirm' && s.phrase, 'replace Eighties')
    assert.ok(s.step === 'confirm' && s.why.includes("Eighties stops being 1980's."), 'names the iPod that loses the list')
    assert.equal(onboardingStep(input({ target: list(), records: [other], typed: 'replace Eighties' })).step, 'prepare')
  })
  test('the same iPod wiped and plugged back in is offered its list, with nothing to confirm', () => {
    const rec = record({ name: 'Eighties' })
    assert.equal(recordForWipedIpod(facts(), [rec])?.listId, EIGHTIES)
    const ask = onboardingStep(input({ records: [rec] }))
    assert.equal(ask.step === 'choose-list' && ask.suggestListId, EIGHTIES)
    assert.equal(ask.step === 'choose-list' ? ask.line : '', 'This looks like Eighties, erased. Set it up as Eighties again?')
    assert.equal(onboardingStep(input({ records: [rec], target: list({ listName: 'Eighties' }) })).step, 'prepare')
    // A released record (the iPod was moved to another list) is not offered.
    assert.equal(recordForWipedIpod(facts(), [{ ...rec, released: true }]), null)
  })
  test('moving an iPod that carries one list to another is confirmed by name', () => {
    const y2k = marker({ id: Y2K, name: 'Y2K' })
    const used = facts({ marker: y2k, catalog: { present: true, readable: true, songs: 352 }, musicFiles: 352 })
    const s = onboardingStep(input({ facts: used, target: list({ listName: 'Eighties' }) }))
    assert.equal(s.step, 'confirm')
    assert.ok(s.step === 'confirm' && s.why.includes('It stops being Y2K and becomes Eighties.'))
    assert.equal(s.step === 'confirm' && s.phrase, 'replace Y2K')
    assert.deepEqual(s.step === 'confirm' && s.onIt.slice(0, 2), ['It’s Y2K.', '352 songs on it.'])
  })
  test('after set-up: first sync, then done, with nothing to confirm', () => {
    const mine = facts({ marker: marker({ name: 'Eighties' }), catalog: { present: true, readable: true, songs: 0 } })
    const first = onboardingStep(input({ facts: mine, target: list({ listName: 'Eighties' }) }))
    assert.equal(first.step, 'first-sync')
    assert.match(first.step === 'first-sync' ? first.line : '', /Press Sync Eighties/)
    assert.match(first.step === 'first-sync' ? first.estimate ?? '' : '', /^It takes about [\d½–]+ (min|hours)\. Keep the Mac awake\.$/)

    const synced = { ...noProgress, firstSync: { songs: 193, at: '2026-11-20T16:00:00.000Z' } }
    // Its card check hasn't run yet (`sealedAt` null): still nothing to press (2026-12-09).
    const unchecked = onboardingStep(input({ facts: mine, records: [record({ name: 'Eighties' })], progress: synced }))
    assert.deepEqual(unchecked, { step: 'done', lines: ['Eighties is set up.'] })

    const sealed = record({ name: 'Eighties', sealedAt: '2026-11-20T17:00:00.000Z', lastSyncedAt: '2026-11-20T16:00:00.000Z' })
    const done = onboardingStep(input({ facts: mine, records: [sealed], progress: { ...synced, bpm: { checked: 183, total: 193 } } }))
    assert.equal(done.step, 'done')
    assert.deepEqual(done.step === 'done' && done.lines, ['Eighties is set up.', 'The BPM playlists for Eighties fill in overnight.'])
    // Every song checked: the BPM line has nothing to say, and is left out.
    const allChecked = onboardingStep(input({ facts: mine, records: [sealed], progress: { ...synced, bpm: { checked: 193, total: 193 } } }))
    assert.deepEqual(allChecked.step === 'done' && allChecked.lines, ['Eighties is set up.'])
  })
})

describe('the checks', () => {
  const status = (f: IpodDeviceFacts, id: string, t: OnboardingTarget | null = list()) => onboardingChecks(f, t).find((c) => c.id === id)!
  const blocked = (f: IpodDeviceFacts, t: OnboardingTarget = list()) => {
    const s = onboardingStep(input({ facts: f, target: t }))
    return s.step === 'checks' && s.blocked
  }
  test('a mini on 1.4.1, FAT32, steady, test passed: nothing stops', () => {
    assert.deepEqual(onboardingChecks(facts(), list()).filter((c) => c.status === 'stop'), [])
    assert.equal(status(facts(), 'storage').status, 'warn', 'a 249.5 GB card is said to be a replacement card')
    assert.equal(status(facts(), 'fits').status, 'ok')
  })
  test('a Classic stops: its database must be signed', () => {
    const classic = facts({ sysInfo: null, usb: { vendor: 'Apple Inc.', productId: 0x1261, serial: 'C' } })
    assert.equal(status(classic, 'model').status, 'stop')
    assert.equal(blocked(classic), true)
  })
  test('Rockbox stops, and says to remove it first', () => {
    assert.equal(status(facts({ rockbox: true }), 'firmware').status, 'stop')
    assert.equal(status(facts({ rockbox: true }), 'firmware').line, 'This iPod runs Rockbox. Remove Rockbox first.')
    assert.equal(blocked(facts({ rockbox: true })), true)
  })
  test('a Mac-formatted iPod is not erased: it runs on HFS+ as it is, and the set-up goes on with a warning', () => {
    const hfs = status(facts({ fs: 'hfs' }), 'format')
    assert.equal(hfs.status, 'warn')
    assert.match(hfs.line, /^Formatted for a Mac\. That works/)
    assert.equal(onboardingStep(input({ facts: facts({ fs: 'hfs' }), target: list() })).step, 'prepare')
    // Anything else is not an iPod's format, and JakeTunes never formats.
    const ex = status(facts({ fs: 'exfat' }), 'format')
    assert.equal(ex.status, 'stop')
    assert.equal(ex.line, 'This iPod needs erasing first. Restore it in Finder, then plug it back in.')
    assert.doesNotMatch(ex.line, /Nothing was changed/)
    assert.equal(blocked(facts({ fs: 'exfat' })), true)
  })
  test('a 3rd generation on old software is warned about lossless; on 2.3 it is fine', () => {
    const old = facts({ sysInfo: parseSysInfo(SYS_3G.replace('0x02308000 (2.3)', '0x02108000 (2.1)')), usb: null, totalBytes: 40 * GB })
    assert.equal(status(old, 'firmware').status, 'warn')
    assert.equal(status(old, 'firmware').line, 'Software 2.1 won’t play lossless songs. Update the iPod to 2.2 or later.')
    assert.equal(status(facts({ sysInfo: parseSysInfo(SYS_3G), usb: null, totalBytes: 40 * GB }), 'firmware').status, 'ok')
  })
  test('a connection that dropped even once in eight looks stops the set-up', () => {
    const flappy = facts({ stable: { tried: 8, ok: 7 } })
    assert.equal(status(flappy, 'connection').status, 'stop')
    assert.equal(status(flappy, 'connection').line, 'The iPod keeps dropping off. Plug it straight into the Mac and check again.')
    assert.equal(blocked(flappy), true)
    assert.equal(status(facts({ stable: { tried: 3, ok: 3 } }), 'connection').status, 'stop', 'three looks is not enough')
  })
  test('a card that didn’t keep the test file stops', () => {
    const bad = facts({ writeTest: { ok: false, bytes: QUICK_TEST_BYTES, reason: 'test file 1 of 1 came back different 12 MB in' } })
    assert.equal(status(bad, 'write-test').status, 'stop')
    assert.equal(blocked(bad), true)
  })
  test('a list bigger than the iPod stops; an empty list only warns', () => {
    const stock = facts({ totalBytes: 4 * GB, freeBytes: 3.9 * GB })
    assert.equal(status(stock, 'fits').status, 'stop')
    assert.match(status(stock, 'fits').line, /needs 6 GB; this iPod holds 4 GB/)
    assert.equal(status(facts(), 'fits', list({ songs: 0, bytes: null })).status, 'warn')
  })
  test('a drive whose format or whose own ID the Mac wouldn’t give is a stop, not a shrug', () => {
    assert.equal(status(facts({ fs: null }), 'format').status, 'stop')
    assert.equal(blocked(facts({ fs: null })), true)
    assert.equal(status(facts({ driveId: null }), 'drive').status, 'stop')
    assert.equal(blocked(facts({ driveId: null })), true)
    assert.equal(onboardingChecks(facts(), list()).find((c) => c.id === 'drive'), undefined)
  })
  test('battery and disk health are never guessed: with nothing to read or do, no line is shown', () => {
    assert.equal(onboardingChecks(facts(), list()).find((c) => c.id === 'battery'), undefined)
    assert.ok(onboardingChecks(facts(), list()).every((c) => !/battery/i.test(c.line)))
  })
})

describe('every later plug-in', () => {
  const mine = facts({ marker: marker({ name: 'Eighties' }), catalog: { present: true, readable: true, songs: 193 }, freeBytes: 30 * GB })
  const rec = record({ name: 'Eighties', lastSyncedAt: '2026-11-21T10:00:00.000Z' })
  const last = { sealed: true, songs: 193 }
  const verdict = (f: IpodDeviceFacts, r: IpodOnboardingRecord | null = rec, l: { sealed: boolean; songs: number } | null = last) =>
    ipodHealthCheck({ facts: f, record: r, list: { name: "1980's", songs: 193 }, lastSync: l })

  test('the same iPod, readable, room, last sync sealed: ok', () => {
    const h = verdict(mine)
    assert.equal(h.verdict, 'ok')
    assert.match(h.checks[0].line, /Eighties\. Set up Nov 20, 2026 · last synced Nov 21, 2026\./)
  })
  test('the card in a different iPod body stops', () => {
    const h = verdict({ ...mine, usb: { vendor: 'Apple Inc.', productId: 0x1205, serial: 'AAAA0000BBBB1111' } })
    assert.equal(h.verdict, 'stop')
    assert.equal(h.checks[0].line, 'The card for Eighties is in a different iPod. Confirm below if that’s right.')
  })
  test('a drive of a different size is a different card', () => {
    assert.equal(verdict({ ...mine, totalBytes: 128 * GB }).verdict, 'stop')
  })
  test('a database that lists a different count than the last sync is said; one that can’t be read stops', () => {
    const drift = verdict({ ...mine, catalog: { present: true, readable: true, songs: 103 } })
    assert.equal(drift.verdict, 'warn')
    assert.equal(drift.checks.find((c) => c.id === 'database')!.line, 'Eighties has 103 songs, not 193. The next sync fixes it.')
    assert.equal(verdict({ ...mine, catalog: { present: true, readable: false, songs: null } }).verdict, 'warn', 'a sync is what repairs it: not a stop')
    assert.equal(verdict({ ...mine, catalog: { present: false, readable: false, songs: null } }).verdict, 'warn')
  })
  test('no room, an unfinished sync, no ID file', () => {
    assert.equal(verdict({ ...mine, freeBytes: 50 * 1024 * 1024 }).verdict, 'warn')
    assert.equal(verdict(mine, rec, { sealed: false, songs: 0 }).verdict, 'warn')
    assert.equal(verdict({ ...mine, marker: null }).verdict, 'stop')
  })
  test('the list grew since the last sync: ok, and ready to sync', () => {
    const h = ipodHealthCheck({ facts: mine, record: rec, list: { name: "1980's", songs: 200 }, lastSync: last })
    assert.equal(h.verdict, 'ok')
    assert.equal(h.checks.find((c) => c.id === 'last-sync')!.line, 'New songs are ready to sync.')
    assert.equal(verdict(mine).checks.find((c) => c.id === 'last-sync')!.line, 'Up to date.', 'same count: nothing new')
  })
})

describe('the Original without its ID file', () => {
  const original = { name: 'Original', serial: '000A27009999EEEE', capacityBytes: 128 * GB }
  const lastSyncPaths = Array.from({ length: 1000 }, (_, i) => `:iPod_Control:Music:F${String(i % 50).padStart(2, '0')}:S${i}.m4a`)
  const base = { marker: null, original, serial: null, totalBytes: 249.5 * GB, catalogName: null, cardPaths: [] as string[], lastSyncPaths }
  test('its serial, or half its songs, or its name on a drive its size: each is enough', () => {
    assert.match(looksLikeOriginal({ ...base, serial: '000A27009999EEEE' }) ?? '', /Original’s serial number/)
    // 600 of the last sync's songs and 300 others: far from the 95% the automatic recognition needs.
    const drifted = [...lastSyncPaths.slice(0, 600), ...Array.from({ length: 300 }, (_, i) => `:iPod_Control:Music:F01:X${i}.m4a`)]
    assert.match(looksLikeOriginal({ ...base, cardPaths: drifted }) ?? '', /600 of the songs on it are songs Original’s last sync put there/)
    assert.match(looksLikeOriginal({ ...base, totalBytes: 128 * GB, catalogName: 'original' }) ?? '', /calls itself Original/)
  })
  test('another iPod is not the Original: a few shared songs, the same size alone, a marked card, no Original on this Mac', () => {
    assert.equal(looksLikeOriginal({ ...base, cardPaths: [...lastSyncPaths.slice(0, 15), ...Array.from({ length: 800 }, (_, i) => `:x:${i}`)] }), null)
    assert.equal(looksLikeOriginal({ ...base, totalBytes: 128 * GB, catalogName: 'punkPod' }), null)
    assert.equal(looksLikeOriginal({ ...base, serial: '000A27009999EEEE', marker: marker() }), null)
    assert.equal(looksLikeOriginal({ ...base, serial: '000A27009999EEEE', original: null }), null)
  })
  test('it is refused as a new iPod, whatever list is picked, and told it looks like the Original', () => {
    const f = facts({ originalEvidence: 'it has Original’s serial number' })
    for (const target of [null, list(), { kind: 'new' } as OnboardingTarget]) {
      const s = onboardingStep(input({ facts: f, target, typed: 'replace IPOD' }))
      assert.equal(s.step === 'refused' && s.why, 'looks-like-the-original')
      assert.equal(s.step === 'refused' ? s.line : '', 'This looks like your Original.')
    }
  })
})

describe('one gate for every handler that writes', () => {
  const at = (over: Partial<OnboardingInput>) => onboardingStep(input(over))
  test('the test file: only while an iPod is being checked and nothing stops it', () => {
    assert.equal(onboardingActionRefusal('test', at({ facts: facts({ stable: null, writeTest: null }), target: list() })), null)
    assert.equal(onboardingActionRefusal('test', at({ facts: facts({ role: 'replica' }) })), 'Sync iPods on the MacBook.')
    // A check that stops: refused; the stops are listed above it.
    assert.equal(onboardingActionRefusal('test', at({ facts: facts({ fs: 'exfat', writeTest: null }), target: list() })), 'Fix the problems above first.')
    assert.match(onboardingActionRefusal('test', at({ facts: facts({ sysInfo: null, usb: null, firmwareFiles: false }), target: list() })) ?? '', /doesn’t look like an iPod/)
    assert.equal(onboardingActionRefusal('test', at({})), 'This iPod isn’t being set up.')
    assert.equal(onboardingActionRefusal('test', at({ target: list() })), 'This iPod isn’t being set up.', 'already at set-up: nothing left to test')
  })
  test('set-up: only when the step is "prepare"; an answer about the test songs: only at the listen step', () => {
    assert.equal(onboardingActionRefusal('prepare', at({ target: list() })), null)
    assert.match(onboardingActionRefusal('prepare', at({ facts: facts({ musicFiles: 5 }), target: list() })) ?? '', /Type “replace IPOD” to go on/)
    // Still at the checks: refused, in words that read as an answer on their own.
    assert.equal(onboardingActionRefusal('prepare', at({ facts: facts({ writeTest: null }), target: list() })), 'Wait for the checks to finish.')
    assert.equal(onboardingActionRefusal('prepare', at({ facts: facts({ fs: 'exfat' }), target: list() })), 'Fix the problems above first.')
    assert.equal(onboardingActionRefusal('prepare', at({})), 'This iPod isn’t ready to set up.')
    const original = marker({ id: 'original-1a2b3c4d', name: 'Original', primary: true })
    for (const a of ['test', 'prepare', 'listened'] as const) assert.match(onboardingActionRefusal(a, at({ facts: facts({ marker: original }), target: list() })) ?? '', /your Original/)
    const mine = facts({ marker: marker(), catalog: { present: true, readable: true, songs: 0 } })
    assert.match(onboardingActionRefusal('listened', at({ facts: mine })) ?? '', /no test on this iPod/)
    assert.equal(onboardingActionRefusal('listened', at({ facts: mine, progress: { ...noProgress, listen: { kind: 'listen', songs: 5, format: 'MP3' } } })), null)
  })
  test('a health stop is a sync refusal with its reason; warnings are not', () => {
    const mine = facts({ marker: marker(), usb: { vendor: 'Apple Inc.', productId: 0x1205, serial: 'AAAA0000BBBB1111' } })
    const stop = ipodHealthCheck({ facts: mine, record: record(), list: null, lastSync: { sealed: true, songs: 193 } })
    assert.equal(healthSyncRefusal(stop), 'The card for 1980\'s is in a different iPod. Confirm below if that’s right.')
    const fine = ipodHealthCheck({ facts: facts({ marker: marker(), catalog: { present: true, readable: true, songs: 190 } }), record: record(), list: null, lastSync: { sealed: true, songs: 193 } })
    assert.equal(fine.verdict, 'warn')
    assert.equal(healthSyncRefusal(fine), null)
  })
})

describe('the write guard', () => {
  const original = marker({ id: 'original-1a2b3c4d', name: 'Original', primary: true })
  test('the Original on the card stops every write, whatever the checks saw', () => {
    for (const at of [null, original, marker()]) {
      assert.match(onboardingWriteRefusal({ markerNow: original, markerAtChecks: at, otherIpods: 0, syncInFlight: false, sameDrive: true }) ?? '', /your Original/)
    }
  })
  test('a card whose ID changed since the checks, a second iPod, a running sync', () => {
    assert.equal(onboardingWriteRefusal({ markerNow: marker({ id: Y2K }), markerAtChecks: null, otherIpods: 0, syncInFlight: false, sameDrive: true }), 'The iPod changed. Start again.')
    assert.equal(onboardingWriteRefusal({ markerNow: null, markerAtChecks: marker(), otherIpods: 0, syncInFlight: false, sameDrive: true }), 'The iPod changed. Start again.')
    assert.match(onboardingWriteRefusal({ markerNow: null, markerAtChecks: null, otherIpods: 1, syncInFlight: false, sameDrive: true }) ?? '', /Two iPods/)
    assert.match(onboardingWriteRefusal({ markerNow: null, markerAtChecks: null, otherIpods: 0, syncInFlight: true, sameDrive: true }) ?? '', /Wait for the sync to finish/)
    assert.equal(onboardingWriteRefusal({ markerNow: null, markerAtChecks: null, otherIpods: 0, syncInFlight: false, sameDrive: true }), null)
    assert.equal(onboardingWriteRefusal({ markerNow: null, markerAtChecks: null, otherIpods: 0, syncInFlight: false, sameDrive: false }), 'The iPod changed. Start again.')
    assert.equal(onboardingWriteRefusal({ markerNow: marker(), markerAtChecks: marker(), otherIpods: 0, syncInFlight: false, sameDrive: true }), null)
  })
})

describe('the record and the words', () => {
  test('a record survives the disk and the wire; junk is dropped, a list is never there twice', () => {
    const rec = record()
    const back = parseOnboardingDoc(JSON.parse(JSON.stringify({ version: 1, devices: [rec, rec, { listId: 'x' }, null, 'nope'] })))
    assert.deepEqual(back, [rec])
    assert.equal(rec.hardware, 'mini-2g')
    assert.equal(rec.firmware, '1.4.1')
    assert.equal(rec.serialSource, 'usb')
    assert.equal(rec.history[0].event, 'set-up')
    assert.deepEqual(parseOnboardingDoc({ devices: 'no' }), [])
  })
  test('setting the same list up again keeps its history', () => {
    const again = buildOnboardingRecord({ listId: EIGHTIES, name: "1980's", facts: facts(), now: '2026-12-01T00:00:00.000Z', previous: record() })
    assert.deepEqual(again.history.map((h) => h.event), ['set-up', 'set-up-again'])
    assert.equal(again.sealedAt, null, 'a set-up again has to be checked again')
  })
  test('the line every Mac and the phone can show', () => {
    assert.equal(onboardedLine(null), 'No iPod carries this list yet')
    assert.equal(onboardedLine(record()), 'Set up Nov 20, 2026 · not synced yet')
    assert.equal(onboardedLine(record({ lastSyncedAt: '2026-11-21T10:00:00.000Z' })), 'Set up Nov 20, 2026 · last synced Nov 21, 2026')
    assert.equal(onboardedLine(record({ released: true })), 'No iPod carries this list yet')
  })
  test('the estimate, the BPM line', () => {
    assert.equal(firstSyncEstimate(0, 5), null)
    assert.equal(firstSyncEstimate(10, null), null)
    // Copy only (nothing to convert): 28 GB at 12 to 4 MB/s, plus the finish.
    assert.equal(firstSyncEstimate(829, 28 * GB), 'It takes about 35 min–2½ hours. Keep the Mac awake.')
    // Converting counts too (Brief 269): 600 four-minute songs to MP3 add over an hour.
    assert.equal(firstSyncEstimate(600, 6 * GB, 600 * 240, 'mp3'), 'It takes about 1–2½ hours. Keep the Mac awake.')
    // Only while some songs aren't checked is there anything to say.
    assert.equal(bpmLine('Y2K', null), '')
    assert.equal(bpmLine('Y2K', { checked: 352, total: 352 }), '')
    assert.equal(bpmLine('Y2K', { checked: 300, total: 352 }), 'The BPM playlists for Y2K fill in overnight.')
  })
  test('the card test: the quick one is 64 MB; the full one fills the free space in files FAT32 can hold', () => {
    const quick = cardTestPlan(249 * GB, { quick: true })
    assert.equal(quick?.totalBytes, QUICK_TEST_BYTES)
    const full = cardTestPlan(249 * GB)
    assert.equal(full?.fileBytes, 1024 ** 3)
    assert.ok(full && full.totalBytes <= 249 * GB - 300 * 1024 * 1024 && full.totalBytes > 247 * GB)
    assert.match(full?.line ?? '', /Songs already on the iPod are not touched/)
    assert.equal(cardTestPlan(100 * 1024 * 1024), null, 'no room to test is said, not attempted')
  })
})

// 2026-11-23: Indie Sleaze, a 2nd-generation nano with a 0-byte SysInfo, was set up with no
// question asked and its first sync wrote no covers. Its USB id (0x1260) said what it was.
describe('album covers: which iPod, settled at set-up', () => {
  const usb = (productId: number | null) => ({ vendor: 'Apple Inc.', productId, serial: '000A2700AAAA0001' })
  const empty = parseSysInfo('')

  test('the colour iPods by USB id (usb.ids / Rockbox), and Jake’s nano', () => {
    assert.equal(hardwareForUsb(0x1260), 'nano-2g', 'measured on Indie Sleaze')
    assert.equal(hardwareForUsb(0x120a), 'nano-1g')
    assert.equal(hardwareForUsb(0x1209), 'video')
    assert.equal(hardwareForUsb(0x1204), 'photo')
    assert.equal(hardwareForUsb(0x1262), null, 'a 3rd-generation nano is not in the cover table')
    assert.equal(hardwareForUsb(null), null)
    assert.equal(detectHardware(empty, usb(0x1260)), 'nano-2g')
    assert.equal(hardwareName('nano-2g'), 'iPod nano (2nd generation)')
    assert.equal(detectHardware(empty, usb(0x1262)), 'other')
  })

  test('hardware → cover family: colour families, none for the grey screens, null when unknown', () => {
    assert.equal(artworkFamilyFor('nano-2g'), 'nano-2g')
    assert.equal(artworkFamilyFor('video'), 'video')
    assert.equal(artworkFamilyFor('mini-2g'), 'none')
    assert.equal(artworkFamilyFor('3g'), 'none')
    assert.equal(artworkFamilyFor('classic'), 'classic')
    assert.equal(artworkFamilyFor('other'), null)
    assert.equal(artworkFamilyFor('unknown'), null)
  })

  test('every family it can answer is a colour family in core/ipod_artwork_models.json', () => {
    const table = JSON.parse(readFileSync(resolvePath(import.meta.dirname, '../../../core/ipod_artwork_models.json'), 'utf-8')) as { families: Array<{ family: string; artwork: boolean }> }
    const colour = new Set(table.families.filter((f) => f.artwork).map((f) => f.family))
    for (const f of ARTWORK_FAMILIES_BY_HARDWARE) assert.ok(colour.has(f), `${f} is in the table`)
    assert.equal(ARTWORK_FAMILIES_BY_HARDWARE.length, colour.size, 'and every colour family in the table has a USB id')
  })

  // Brief 270: an answer here used to let any iPod through, a nano 3g (0x1262) included, and it
  // got the mini's song list. The question is now only for an iPod JakeTunes set up itself.
  test('an iPod JakeTunes set up that names no model: the checks stop on "Which iPod is this?" until Jake answers ("No colour screen" counts)', () => {
    const noModel = { vendor: 'Apple Inc.', productId: null, serial: '000A2700AAAA0001' }
    const rec = record({ serial: '000A2700AAAA0001', hardware: 'unknown' })
    const blank = facts({ sysInfo: empty, usb: noModel })
    const TIED = { tied: true, recorded: 'unknown' as const }
    const stop = onboardingChecks(blank, list(), TIED).find((c) => c.id === 'covers')
    assert.deepEqual(stop, { id: 'covers', status: 'stop', line: 'Which iPod is this?' })
    const step = onboardingStep(input({ facts: blank, target: list(), name: '80sPod', records: [rec] }))
    assert.equal(step.step === 'checks' && step.blocked, true)
    assert.equal(onboardingActionRefusal('prepare', step), 'Fix the problems above first.')
    for (const answer of ['nano-2g', 'none']) {
      const answered = facts({ sysInfo: empty, usb: noModel, artworkFamily: answer })
      assert.equal(onboardingChecks(answered, list(), TIED).some((c) => c.id === 'covers'), false, answer)
      assert.equal(onboardingStep(input({ facts: answered, target: list(), name: '80sPod', records: [rec] })).step, 'prepare', answer)
    }
    // No SysInfo and no USB at all: asked too.
    assert.equal(needsArtworkAnswer({ sysInfo: null, usb: null }), true)
  })

  test('an iPod nothing names, or a kind never synced, that JakeTunes did not set up: stopped, not asked, and no answer lets it through', () => {
    const cases: Array<[string, ReturnType<typeof facts>, string]> = [
      ['a nano 3g by its USB id', facts({ sysInfo: empty, usb: usb(0x1262) }), UNSUPPORTED_IPOD_LINE],
      ['names nothing, songs on it', facts({ sysInfo: empty, usb: { vendor: 'Apple Inc.', productId: null, serial: '000A2700AAAA0009' } }), UNNAMED_IPOD_LINE],
    ]
    for (const [what, f, line] of cases) {
      for (const artworkFamily of [undefined, 'nano-2g', 'video', 'none']) {
        const ff = { ...f, artworkFamily: artworkFamily ?? null }
        const checks = onboardingChecks(ff, list())
        assert.deepEqual(checks.find((c) => c.id === 'model'), { id: 'model', status: 'stop', line }, what)
        assert.equal(checks.some((c) => c.id === 'covers'), false, `${what}: not asked`)
        const step = onboardingStep(input({ facts: ff, target: list(), name: '80sPod' }))
        assert.equal(step.step === 'checks' && step.blocked, true, `${what}, answer ${artworkFamily}`)
        assert.equal(onboardingActionRefusal('prepare', step), 'Fix the problems above first.')
      }
    }
    // Picking another list's unnamed record does not let a stranger through its own list.
    const elsewhere = record({ listId: 'another-list', hardware: 'unknown', serial: null })
    assert.equal(onboardingStep(input({ facts: cases[1][1], target: list(), name: '80sPod', records: [elsewhere] })).step, 'checks')
    // A kind never synced stays stopped even on an iPod JakeTunes has a record of.
    assert.equal(onboardingChecks(facts({ sysInfo: empty, usb: usb(0x1262) }), list(), true).find((c) => c.id === 'model')?.status, 'stop')
  })

  test('known without asking: the USB id, a model in SysInfo, a grey-screen iPod; the Classic stops on its own check', () => {
    assert.equal(needsArtworkAnswer({ sysInfo: empty, usb: usb(0x1260) }), false, 'Indie Sleaze')
    assert.equal(onboardingStep(input({ facts: facts({ sysInfo: empty, usb: usb(0x1260) }), target: list(), name: '80sPod' })).step, 'prepare')
    assert.equal(needsArtworkAnswer({ sysInfo: parseSysInfo('ModelNumStr: MA477\n'), usb: null }), false, 'core/ipod_artwork.py reads the model itself')
    assert.equal(needsArtworkAnswer({ sysInfo: parseSysInfo(SYS_MINI_2G), usb: null }), false)
    assert.equal(needsArtworkAnswer({ sysInfo: empty, usb: usb(0x1205) }), false, 'a mini has no colour screen')
    assert.equal(needsArtworkAnswer({ sysInfo: null, usb: usb(0x1261) }), false)
    assert.equal(onboardingChecks(facts({ sysInfo: null, usb: usb(0x1261) }), list()).some((c) => c.id === 'covers'), false)
  })
})

// Brief 270, package A. The stops above must never reach one of the six iPods that work. Each
// row is that iPod as this Mac's set-up records have it on 2026-12-10 (model, software), with
// no serial: the Original has no record, and two name no model at all.
describe('the six working iPods, and what comes back after a wipe (Brief 270)', () => {
  // The record shapes this Mac really holds. The two that name no model have no serial either.
  const SIX: Array<{ name: string; hardware: IpodOnboardingRecord['hardware']; sys: string; usbId: number | null }> = [
    { name: 'Original', hardware: 'mini-1g', sys: SYS_MINI_1G, usbId: 0x1205 },
    { name: 'punkPod', hardware: 'mini-2g', sys: SYS_MINI_2G, usbId: 0x1205 },
    { name: 'Y2KPod', hardware: '3g', sys: SYS_3G, usbId: 0x1201 },
    { name: 'IndieSleaze', hardware: 'unknown', sys: '', usbId: 0x1260 },
    { name: 'iBANDCAMP', hardware: 'unknown', sys: '', usbId: 0x1209 },
    { name: 'Gen 1', hardware: '1g', sys: SYS_1G, usbId: null },
  ]
  for (const ipod of SIX) {
    const recorded = ipod.name === 'Original' ? null : ipod.hardware
    test(`${ipod.name}: a sync is not refused for its model`, () => {
      const sys = parseSysInfo(ipod.sys)
      assert.equal(syncHardwareRefusal(sys, null, recorded, ipod.name), null, 'USB lookup answers nothing (today)')
      if (ipod.name !== 'Original') assert.equal(syncHardwareRefusal(null, null, recorded, ipod.name), null, 'SysInfo unreadable')
      if (ipod.usbId !== null) assert.equal(syncHardwareRefusal(sys, { vendor: 'Apple Inc.', productId: ipod.usbId, serial: null }, recorded, ipod.name), null, 'USB lookup working')
      assert.equal(modelSupport(ipodModelDecision({ sysInfo: sys, usb: ipod.usbId === null ? null : { vendor: 'Apple Inc.', productId: ipod.usbId, serial: null }, recorded }).hardware), 'supported')
    })
    if (ipod.name === 'Original') continue // never set up through these steps: known by its own ID file
    const named = ipod.hardware !== 'unknown'
    const rec = record({ name: ipod.name, hardware: ipod.hardware, serial: named ? '000A2700AAAA00F1' : null, serialSource: named ? 'card' : null })
    const wipedStep = (f: ReturnType<typeof facts>) => onboardingStep(input({ facts: f, target: list(), name: '80sPod', records: [rec], typed: 'replace Eighties' }))
    if (named) {
      test(`${ipod.name}, its ID file gone and its SysInfo still naming its serial: its record is found and set-up goes on`, () => {
        const sys = { ...parseSysInfo(ipod.sys), firewireGuid: '000A2700AAAA00F1' }
        const step = wipedStep(facts({ sysInfo: sys, usb: null, artworkFamily: 'none' }))
        assert.ok(!(step.step === 'checks' && step.blocked), JSON.stringify(step))
        assert.notEqual(step.step, 'refused', JSON.stringify(step))
      })
    }
    test(`${ipod.name}, wiped completely (no ID file, no SysInfo, USB answers nothing): stopped, whatever list is picked`, () => {
      const step = wipedStep(facts({ sysInfo: null, usb: null, artworkFamily: 'none' }))
      assert.equal(step.step === 'checks' && step.blocked, true, JSON.stringify(step))
      assert.equal(step.step === 'checks' && step.checks.find((c) => c.id === 'model')?.line, UNNAMED_IPOD_LINE)
      assert.equal(onboardingActionRefusal('prepare', step), 'Fix the problems above first.')
    })
    if (ipod.usbId !== null) {
      test(`${ipod.name}, wiped completely, once the USB lookup names it (package B): set-up goes on`, () => {
        const step = wipedStep(facts({ sysInfo: null, usb: { vendor: 'Apple Inc.', productId: ipod.usbId, serial: '000A2700AAAA00F2' }, artworkFamily: 'none' }))
        assert.ok(!(step.step === 'checks' && step.blocked), JSON.stringify(step))
      })
    }
  }

  test('picking a list whose record names no model and no serial is not evidence: an unrelated iPod that names nothing is stopped', () => {
    const rec = record({ name: 'IndieSleaze', hardware: 'unknown', serial: null, serialSource: null })
    for (const sysInfo of [null, parseSysInfo('')]) {
      const stranger = facts({ sysInfo, usb: { vendor: 'Apple Inc.', productId: null, serial: null }, artworkFamily: 'nano-2g' })
      const step = onboardingStep(input({ facts: stranger, target: list(), name: '80sPod', records: [rec], typed: 'replace Eighties' }))
      assert.equal(step.step === 'checks' && step.blocked, true, JSON.stringify(step))
      assert.equal(step.step === 'checks' && step.checks.find((c) => c.id === 'model')?.line, UNNAMED_IPOD_LINE)
    }
  })
})

describe('one model decision for set-up and sync (Brief 270)', () => {
  const USB = (productId: number | null) => ({ vendor: 'Apple Inc.', productId, serial: null })
  const blank = parseSysInfo('')
  const CASES: Array<{ what: string; sysInfo: ReturnType<typeof parseSysInfo> | null; usb: ReturnType<typeof USB> | null; recorded: IpodOnboardingRecord['hardware'] | null; hardware: string; support: string; refusal: RegExp | null }> = [
    { what: 'a Classic by its SysInfo', sysInfo: parseSysInfo('ModelNumStr: MB565\n'), usb: null, recorded: null, hardware: 'classic', support: 'unsupported', refusal: /iPod Classic/ },
    { what: 'a Classic with blank SysInfo, named by USB', sysInfo: blank, usb: USB(0x1261), recorded: 'unknown', hardware: 'classic', support: 'unsupported', refusal: /iPod Classic/ },
    { what: 'a Classic on record, a later read naming nothing', sysInfo: blank, usb: null, recorded: 'classic', hardware: 'classic', support: 'unsupported', refusal: /iPod Classic/ },
    { what: 'a Classic on record, USB vendor only', sysInfo: null, usb: USB(null), recorded: 'classic', hardware: 'classic', support: 'unsupported', refusal: /iPod Classic/ },
    { what: 'an unsupported kind on record, a later read naming nothing', sysInfo: blank, usb: null, recorded: 'other', hardware: 'other', support: 'unsupported', refusal: /can’t sync/ },
    { what: 'a nano 3g by its USB id', sysInfo: blank, usb: USB(0x1262), recorded: null, hardware: 'other', support: 'unsupported', refusal: /can’t sync/ },
    { what: 'a nano 3g by USB, recorded as a mini', sysInfo: blank, usb: USB(0x1262), recorded: 'mini-2g', hardware: 'other', support: 'unsupported', refusal: /can’t sync/ },
    { what: 'a 4th-generation iPod by its board', sysInfo: parseSysInfo('BoardHwName: iPod Q21\n'), usb: null, recorded: null, hardware: '4g', support: 'unverified', refusal: /hasn’t been tested/ },
    { what: 'a 4th-generation iPod by USB', sysInfo: blank, usb: USB(0x1203), recorded: null, hardware: '4g', support: 'unverified', refusal: /hasn’t been tested/ },
    { what: 'an iPod photo by USB', sysInfo: blank, usb: USB(0x1204), recorded: null, hardware: 'photo', support: 'unverified', refusal: /hasn’t been tested/ },
    { what: 'an iPod photo by its model number', sysInfo: parseSysInfo('ModelNumStr: MA079\n'), usb: null, recorded: null, hardware: 'photo', support: 'unverified', refusal: /hasn’t been tested/ },
    { what: 'a 1st-generation nano by USB', sysInfo: blank, usb: USB(0x120a), recorded: null, hardware: 'nano-1g', support: 'unverified', refusal: /hasn’t been tested/ },
    { what: 'a 1st-generation nano by its model number', sysInfo: parseSysInfo('ModelNumStr: MA350\n'), usb: null, recorded: null, hardware: 'nano-1g', support: 'unverified', refusal: /hasn’t been tested/ },
    { what: 'a 4th-generation iPod on record, a later read naming nothing', sysInfo: blank, usb: null, recorded: '4g', hardware: '4g', support: 'unverified', refusal: /hasn’t been tested/ },
    { what: 'the 1st-generation full-size iPod', sysInfo: parseSysInfo(SYS_1G), usb: null, recorded: '1g', hardware: '1g', support: 'supported', refusal: null },
    { what: 'the 1st-generation iPod by its model number alone', sysInfo: parseSysInfo('ModelNumStr: M8541\n'), usb: null, recorded: null, hardware: '1g', support: 'supported', refusal: null },
    { what: 'a 2nd-generation nano saying MA477, USB lookup unavailable', sysInfo: parseSysInfo('ModelNumStr: MA477\n'), usb: null, recorded: 'unknown', hardware: 'nano-2g', support: 'supported', refusal: null },
    { what: 'a 2nd-generation nano saying A477 with no M', sysInfo: parseSysInfo('ModelNumStr: A477\n'), usb: null, recorded: null, hardware: 'nano-2g', support: 'supported', refusal: null },
    { what: 'a 5th-generation iPod by USB', sysInfo: blank, usb: USB(0x1209), recorded: 'unknown', hardware: 'video', support: 'supported', refusal: null },
    { what: 'a working mini whose SysInfo reads as garbage once', sysInfo: parseSysInfo('BoardHwName: \u0000garbled\n'), usb: null, recorded: 'mini-2g', hardware: 'mini-2g', support: 'supported', refusal: null },
    { what: 'garbage SysInfo and nothing on record', sysInfo: parseSysInfo('BoardHwName: \u0000garbled\n'), usb: null, recorded: null, hardware: 'other', support: 'unsupported', refusal: /can’t sync/ },
    { what: 'names nothing, nothing on record', sysInfo: blank, usb: null, recorded: null, hardware: 'unknown', support: 'unidentified', refusal: null },
  ]
  for (const c of CASES) {
    test(`${c.what}: ${c.support}, the same at set-up and at sync`, () => {
      const d = ipodModelDecision({ sysInfo: c.sysInfo, usb: c.usb, recorded: c.recorded, name: 'Big One' })
      assert.equal(d.hardware, c.hardware)
      assert.equal(d.support, c.support)
      // Sync.
      const atSync = syncHardwareRefusal(c.sysInfo, c.usb, c.recorded, 'Big One')
      if (c.refusal) assert.match(atSync ?? '', c.refusal)
      else assert.equal(atSync, null)
      // Set-up: an ID file and a record don't soften it, and neither does any covers answer.
      for (const tied of [true, false]) {
        const f = facts({ sysInfo: c.sysInfo, usb: c.usb, artworkFamily: 'none' })
        const model = onboardingChecks(f, list(), { tied, recorded: c.recorded }).find((x) => x.id === 'model')!
        if (c.refusal) { assert.equal(model.status, 'stop'); assert.match(model.line, c.refusal) }
        else if (c.support === 'unidentified') assert.equal(model.status, tied ? 'unknown' : 'stop')
        else assert.notEqual(model.status, 'stop', model.line)
      }
    })
  }
})
