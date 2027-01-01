// Brief 270 B: which iPod is this, from the Mac's side.
//
// The USB reports below are MADE UP in the shape macOS 26 gives (`ioreg -r -c IOUSBHostDevice -l`
// and `system_profiler SPUSBHostDataType -json`); the field names are the ones a real capture
// showed on 2026-12-09. Nothing here has read a real iPod: see the report for what was.
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { usbFactsFromHostProfile, usbFactsFromIoreg, usbFactsFromProfile } from '../ipod-onboarding.ts'
import {
  detectHardware, deviceSerial, deviceSerials, sameBodyAsNoted, healthBlindRefusal, identityChange, ipodHealthCheck, knownByItsDrive, sameIpodOffer, ipodModelDecision, ipodUsb, noteUsbIdentity, parseOnboardingDoc, recordForWipedIpod,
  serialOnRecord, type IpodDeviceFacts, type IpodOnboardingRecord,
} from '../../common/ipod-onboarding.ts'

const IOREG = `+-o Root Hub Simulation@03000000  <class IOUSBHostDevice, id 0x100000aaa, registered, matched, active, busy 0 (3 ms), retain 20>
  | {
  |   "idProduct" = 32775
  |   "idVendor" = 1452
  |   "USB Product Name" = "Hub"
  | }
  |
  +-o iPod@03100000  <class IOUSBHostDevice, id 0x100000bbb, registered, matched, active, busy 0 (12 ms), retain 30>
  | | {
  | |   "idProduct" = 4705
  | |   "idVendor" = 1452
  | |   "USB Vendor Name" = "Apple Inc."
  | |   "USB Product Name" = "iPod"
  | |   "USB Serial Number" = "000A27001111AAAA"
  | |   "locationID" = 51380224
  | | }
  | |
  | +-o IOUSBHostInterface@0  <class IOUSBHostInterface, id 0x100000bbc, registered, matched, active, busy 0 (9 ms), retain 9>
  |   +-o IOUSBMassStorageDriver  <class IOUSBMassStorageDriver, id 0x100000bbd, registered, matched, active, busy 0 (8 ms), retain 8>
  |     +-o Apple iPod Media  <class IOMedia, id 0x100000bbe, registered, matched, active, busy 0 (5 ms), retain 12>
  |       | {
  |       |   "Whole" = Yes
  |       |   "BSD Name" = "disk9"
  |       | }
  |       +-o IPOD@2  <class IOMedia, id 0x100000bbf, registered, matched, active, busy 0 (1 ms), retain 10>
  |           {
  |             "BSD Name" = "disk9s2"
  |           }
  +-o Card Reader@03200000  <class IOUSBHostDevice, id 0x100000ccc, registered, matched, active, busy 0 (12 ms), retain 30>
    | {
    |   "idProduct" = 1895
    |   "idVendor" = 2316
    |   "USB Serial Number" = "READER0001"
    | }
    +-o Reader Media  <class IOMedia, id 0x100000ccd, registered, matched, active, busy 0 (5 ms), retain 12>
        {
          "BSD Name" = "disk10"
        }
`

const HOST_PROFILE = { SPUSBHostDataType: [{ _name: 'USB 3.1 Bus', USBKeyHardwareType: 'Built-in', _items: [
  { _name: 'iPod', USBDeviceKeyProductID: '0x1261', USBDeviceKeyVendorID: '0x05ac', USBDeviceKeyVendorName: 'Apple Inc.', USBDeviceKeySerialNumber: '000A27001111AAAA', USBKeyLocationID: '0x03100000' },
  { _name: 'Reader', USBDeviceKeyProductID: '0x0767', USBDeviceKeyVendorID: '0x090c', USBDeviceKeySerialNumber: 'READER0001', USBKeyLocationID: '0x03200000' },
] }] }

describe('the USB side of a disk on macOS 26 (made-up reports in the real shape)', () => {
  test('the registry: the USB device above the disk, not its neighbours', () => {
    assert.deepEqual(usbFactsFromIoreg(IOREG, 'disk9'), { vendor: 'Apple Inc.', vendorId: 0x05ac, productId: 0x1261, serial: '000A27001111AAAA' })
    assert.deepEqual(usbFactsFromIoreg(IOREG, 'disk10'), { vendor: null, vendorId: 0x090c, productId: 0x0767, serial: 'READER0001' })
  })
  test('the registry: a disk that isn’t on USB, an empty answer, or junk is null', () => {
    assert.equal(usbFactsFromIoreg(IOREG, 'disk3'), null)
    assert.equal(usbFactsFromIoreg(IOREG, 'disk9s2')?.serial, '000A27001111AAAA', 'a slice of that disk is the same device')
    assert.equal(usbFactsFromIoreg('', 'disk9'), null)
    assert.equal(usbFactsFromIoreg('"BSD Name" = "disk9"\n', 'disk9'), null)
  })
  test('system_profiler’s new shape: matched by where it is plugged in', () => {
    const path = 'IODeviceTree:/arm-io@10F00000/usb-drd1@2280000/usb-drd1-port-hs@03100000'
    assert.deepEqual(usbFactsFromHostProfile(HOST_PROFILE, path), { vendor: 'Apple Inc.', vendorId: 0x05ac, productId: 0x1261, serial: '000A27001111AAAA' })
    assert.equal(usbFactsFromHostProfile(HOST_PROFILE, 'IODeviceTree:/arm-io/usb@09900000'), null, 'no device at that place')
    assert.equal(usbFactsFromHostProfile(HOST_PROFILE, null), null)
    assert.equal(usbFactsFromProfile(HOST_PROFILE, 'disk9'), null, 'the old reader finds nothing in the new shape: that was the gap')
  })
  test('an iPod behind a hub: the hub is never taken for it, and neither is a device that isn’t an Apple iPod', () => {
    const viaHub = { SPUSBHostDataType: [{ _items: [
      { _name: 'Hub', USBDeviceKeyProductID: '0x8007', USBDeviceKeyVendorID: '0x05ac', USBDeviceKeySerialNumber: 'HUB1', USBKeyLocationID: '0x01100000' },
      { _name: 'iPod', USBDeviceKeyProductID: '0x1209', USBDeviceKeyVendorID: '0x05ac', USBDeviceKeySerialNumber: 'IPOD1', USBKeyLocationID: '0x01130000' },
    ] }] }
    assert.equal(usbFactsFromHostProfile(viaHub, 'IODeviceTree:/arm-io/usb@01100000')?.serial ?? null, null, 'a path that stops at the hub names nothing')
    assert.equal(usbFactsFromHostProfile(viaHub, 'IODeviceTree:/arm-io/usb@01100000/port@01130000')?.serial, 'IPOD1')
    assert.equal(usbFactsFromHostProfile(HOST_PROFILE, 'x@03200000'), null, 'the card reader')
  })
  test('two devices at the same place is no answer', () => {
    const twice = { SPUSBHostDataType: [{ _items: [HOST_PROFILE.SPUSBHostDataType[0]._items[0], HOST_PROFILE.SPUSBHostDataType[0]._items[0]] }] }
    assert.equal(usbFactsFromHostProfile(twice, 'x@03100000'), null)
  })
})

describe('a USB device that isn’t Apple’s never names an iPod', () => {
  test('a card reader’s product id is not looked up, and it is not "a kind of iPod"', () => {
    const reader = { vendor: 'Generic', vendorId: 0x090c, productId: 0x1261, serial: 'X' }
    assert.equal(ipodUsb(reader), null)
    assert.equal(detectHardware(null, reader), 'unknown')
    assert.equal(detectHardware(null, { vendor: 'Apple Inc.', vendorId: 0x05ac, productId: 0x1261, serial: 'X' }), 'classic')
    assert.equal(detectHardware(null, { vendor: 'Apple Inc.', productId: 0x1261, serial: 'X' }), 'classic', 'a report with no vendor id is read as before')
    assert.deepEqual(deviceSerials({ sysInfo: null, usb: reader }), { usb: null, card: null })
    assert.equal(deviceSerial({ sysInfo: null, usb: reader }), null, 'its serial is not the iPod’s')
  })
})

const marker = (id: string, name: string) => ({ version: 1 as const, id, name, color: null, purpose: null, primary: false, createdAt: '2026-11-01T00:00:00.000Z' })
function facts(over: Partial<IpodDeviceFacts>): IpodDeviceFacts {
  return {
    driveId: 'SIM|1', volumeLabel: 'IPOD', fs: 'fat32', totalBytes: 1e11, freeBytes: 9e10, sysInfo: null, usb: null,
    marker: null, catalog: { present: false, readable: false, songs: null }, musicFiles: 0, firmwareFiles: false, rockbox: false,
    stable: { tried: 3, ok: 3 }, writeTest: null, otherIpods: 0, syncInFlight: false, role: 'hub', ...over,
  } as IpodDeviceFacts
}
const rec = (over: Partial<IpodOnboardingRecord>): IpodOnboardingRecord => parseOnboardingDoc({ version: 1, devices: [{
  listId: 'list-a', name: 'Sim A', hardware: 'unknown', firmware: null, serial: null, serialSource: null, capacityBytes: 1e11,
  onboardedAt: '2026-11-01T00:00:00.000Z', sealedAt: null, lastSyncedAt: '2026-12-01T00:00:00.000Z', lastSyncSongs: 200, released: false, history: [], ...over,
}] })[0]
const APPLE = (productId: number | null, serial: string | null) => ({ vendor: 'Apple Inc.', vendorId: 0x05ac, productId, serial })

describe('the body’s USB serial on the record', () => {
  test('noted the first time USB answers, for the iPod its ID file ties to the record', () => {
    const r = rec({})
    const next = noteUsbIdentity(r, facts({ marker: marker('list-a', 'Sim A'), usb: APPLE(0x1209, '000a2700bbbb0001') }))
    assert.equal(next?.usbSerial, '000A2700BBBB0001')
    assert.equal(next?.usbProductId, 0x1209)
    assert.equal(next?.serial, null, 'what was on the record stays')
    assert.equal(noteUsbIdentity(next!, facts({ marker: marker('list-a', 'Sim A'), usb: APPLE(0x1209, '000A2700BBBB0001') })), null, 'nothing new the second time')
    const back = parseOnboardingDoc(JSON.parse(JSON.stringify({ version: 1, devices: [next] })))[0]
    assert.equal(back.usbSerial, '000A2700BBBB0001')
  })
  test('never from an iPod with no ID file, another list’s ID file, a non-Apple device, or over a different serial', () => {
    const r = rec({})
    assert.equal(noteUsbIdentity(r, facts({ usb: APPLE(0x1209, 'S1') })), null)
    assert.equal(noteUsbIdentity(r, facts({ marker: marker('list-b', 'Other'), usb: APPLE(0x1209, 'S1') })), null)
    assert.equal(noteUsbIdentity(r, facts({ marker: marker('list-a', 'Sim A'), usb: { vendor: 'Generic', vendorId: 0x090c, productId: 1, serial: 'S1' } })), null)
    assert.equal(noteUsbIdentity(rec({ usbSerial: 'S0' }), facts({ marker: marker('list-a', 'Sim A'), usb: APPLE(0x1209, 'S1') })), null)
    assert.equal(noteUsbIdentity(rec({ released: true }), facts({ marker: marker('list-a', 'Sim A'), usb: APPLE(0x1209, 'S1') })), null)
  })
  test('a record that knows the SysInfo serial takes a USB serial only from an iPod showing that one (a cloned card in another body)', () => {
    const r = rec({ serial: 'CARD0001', serialSource: 'card' })
    const sys = (guid: string) => ({ modelNumStr: null, boardHwName: null, firmware: null, serial: null, firewireGuid: guid, ipodFamily: null }) as never
    assert.equal(noteUsbIdentity(r, facts({ marker: marker('list-a', 'Sim A'), usb: APPLE(0x1205, 'BODY2'), sysInfo: null })), null)
    assert.equal(noteUsbIdentity(r, facts({ marker: marker('list-a', 'Sim A'), usb: APPLE(0x1205, 'BODY2'), sysInfo: sys('CARD9999') })), null)
    assert.equal(noteUsbIdentity(r, facts({ marker: marker('list-a', 'Sim A'), usb: APPLE(0x1205, 'BODY1'), sysInfo: sys('CARD0001') }))?.usbSerial, 'BODY1')
  })
})

describe('after a complete wipe: known again by its body', () => {
  test('no ID file, no SysInfo: the USB serial on its record finds it; a stranger’s finds nothing', () => {
    const records = [rec({ usbSerial: 'BODYA', usbProductId: 0x1209 }), rec({ listId: 'list-b', name: 'Sim B', usbSerial: 'BODYB' })]
    assert.equal(recordForWipedIpod(facts({ usb: APPLE(0x1209, 'bodya') }), records)?.listId, 'list-a')
    assert.equal(recordForWipedIpod(facts({ usb: APPLE(0x1209, 'BODYZ') }), records), null)
    assert.equal(recordForWipedIpod(facts({ usb: null }), records), null, 'USB answering nothing still stops')
    assert.equal(recordForWipedIpod(facts({ usb: { vendor: 'Generic', vendorId: 0x090c, productId: 1, serial: 'BODYA' } }), records), null, 'another maker’s device with the same serial text')
  })
  test('a record never noted over USB (the iPod has not been plugged in since) is not found: it stops', () => {
    assert.equal(recordForWipedIpod(facts({ usb: APPLE(0x1209, 'BODYA') }), [rec({})]), null)
  })
  test('a copied SysInfo does not outvote the body: USB on both sides decides', () => {
    const r = rec({ serial: 'CARD0001', serialSource: 'card', usbSerial: 'BODY1' })
    const sys = { modelNumStr: null, boardHwName: null, firmware: null, serial: null, firewireGuid: 'CARD0001', ipodFamily: null } as never
    assert.equal(serialOnRecord({ usb: APPLE(0x1205, 'BODY2'), sysInfo: sys }, r), false)
    assert.equal(serialOnRecord({ usb: APPLE(0x1205, 'BODY1'), sysInfo: null }, r), true)
    assert.equal(serialOnRecord({ usb: null, sysInfo: sys }, r), true, 'with USB silent the SysInfo serial is what there is, as before')
  })
  test('a set-up iPod whose body is not the one on record is a body change (the cloned-card case)', () => {
    const r = rec({ serial: 'CARD0001', serialSource: 'card', usbSerial: 'BODY1' })
    const f = facts({ marker: marker('list-a', 'Sim A'), usb: APPLE(0x1205, 'BODY2') })
    assert.equal(identityChange(f, r)?.kind, 'body')
    assert.equal(identityChange(facts({ marker: marker('list-a', 'Sim A'), usb: APPLE(0x1205, 'BODY1') }), r), null)
    assert.equal(identityChange(facts({ marker: marker('list-a', 'Sim A'), usb: null }), r), null, 'USB silent: not called a change')
  })
})

describe('the Original is held to its body, and to nothing else (Brief 270)', () => {
  const original = { ...marker('original-1a2b3c4d', 'Original'), primary: true }
  const r = () => rec({ listId: 'original-1a2b3c4d', name: 'Original', serial: 'BODY1', serialSource: 'usb', usbSerial: 'BODY1', capacityBytes: 4e9 })
  test('the body on record, read again: nothing changed', () => {
    assert.equal(identityChange(facts({ marker: original, usb: APPLE(0x1205, 'BODY1'), totalBytes: 4e9 }), r()), null)
    assert.equal(identityChange(facts({ marker: original, usb: APPLE(0x1205, 'body1'), totalBytes: 4e9 }), r()), null, 'case is not a difference')
  })
  test('another body carrying its ID file (a copy of its card): a body change, with the words to confirm it', () => {
    const f = facts({ marker: original, usb: APPLE(0x1205, 'BODY2'), totalBytes: 4e9 })
    assert.equal(identityChange(f, r())?.kind, 'body')
    assert.deepEqual(sameIpodOffer(f, r()), { phrase: 'this is Original', lines: ['Is this still Original, with a new body?'] })
    const check = ipodHealthCheck({ facts: f, record: r(), list: null, lastSync: null }).checks.find((c) => c.id === 'identity')
    assert.deepEqual([check?.status, check?.line], ['stop', 'The card for Original is in a different iPod. Confirm below if that’s right.'])
  })
  test('USB silent, no body on its record, or no record at all: not called a change', () => {
    assert.equal(identityChange(facts({ marker: original, usb: null }), r()), null)
    assert.equal(identityChange(facts({ marker: original, usb: APPLE(0x1205, 'BODY2') }), rec({ listId: 'original-1a2b3c4d', serial: 'CARD0001', serialSource: 'card' })), null)
    assert.equal(identityChange(facts({ marker: original, usb: APPLE(0x1205, 'BODY2') }), null), null)
    const check = ipodHealthCheck({ facts: facts({ marker: original, usb: APPLE(0x1205, 'BODY2') }), record: null, list: null, lastSync: null }).checks.find((c) => c.id === 'identity')
    assert.deepEqual([check?.status, check?.line], ['ok', 'Original, your Original.'])
  })
  test('its card size is never held against it, unlike every other iPod', () => {
    assert.equal(identityChange(facts({ marker: original, usb: APPLE(0x1205, 'BODY1'), totalBytes: 128e9 }), r()), null)
    assert.equal(identityChange(facts({ marker: marker('list-a', 'Sim A'), usb: APPLE(0x1205, 'BODY1'), totalBytes: 128e9 }), rec({ usbSerial: 'BODY1', capacityBytes: 4e9 }))?.kind, 'card')
  })
})

describe('the first USB answer must not stop an iPod that has been syncing', () => {
  const usbOnly = (productId: number) => ({ sysInfo: null, usb: APPLE(productId, 'S'), recorded: 'unknown' as const })
  test('named only by USB, as a kind the tables call untested or don’t list: refused when new, let through when JakeTunes has synced it', () => {
    assert.notEqual(ipodModelDecision({ ...usbOnly(0x8007), provenBySync: true }).refusal, null, 'an Apple device outside the iPod range is never let through')
    for (const id of [0x1204 /* photo */, 0x120a /* nano 1g */, 0x1203 /* 4th gen */, 0x1262 /* not in the table */]) {
      assert.notEqual(ipodModelDecision(usbOnly(id)).refusal, null, `new: 0x${id.toString(16)}`)
      assert.equal(ipodModelDecision({ ...usbOnly(id), provenBySync: true }).refusal, null, `synced before: 0x${id.toString(16)}`)
    }
  })
  test('a Classic is refused whatever its record says', () => {
    assert.match(ipodModelDecision({ ...usbOnly(0x1261), provenBySync: true }).refusal ?? '', /Classic/)
  })
  test('the exception is only for an iPod nothing else names: SysInfo or a record naming an untested kind still stops it', () => {
    const photoBySysInfo = { modelNumStr: null, boardHwName: 'iPod Q21', firmware: null, serial: null, firewireGuid: null, ipodFamily: null } as never
    assert.notEqual(ipodModelDecision({ sysInfo: photoBySysInfo, usb: APPLE(0x1203, 'S'), recorded: 'unknown', provenBySync: true }).refusal, null)
    assert.notEqual(ipodModelDecision({ sysInfo: null, usb: APPLE(0x1204, 'S'), recorded: 'photo', provenBySync: true }).refusal, null)
    assert.notEqual(ipodModelDecision({ sysInfo: null, usb: APPLE(0x1204, 'S'), recorded: 'classic', provenBySync: true }).refusal, null)
  })
})

describe('the body’s serial can’t be read today: known by its own drive instead (2027-01-01, a sync refused twice)', () => {
  const VOL = '0A1B2C3D-0000-3000-8000-00000000261C'
  const noted = () => rec({ usbSerial: 'B1', usbProductId: 0x1260, volumeId: VOL })
  const f = (over: Partial<IpodDeviceFacts> = {}) => facts({ marker: marker('list-a', 'Sim A'), driveId: `${VOL}|100000000000`, usb: APPLE(0x1260, null), ...over })
  test('the drive’s id is noted beside the serial, and survives the file', () => {
    const next = noteUsbIdentity(rec({ usbSerial: 'B1', usbProductId: 0x1260 }), f({ usb: APPLE(0x1260, 'B1') }))
    assert.equal(next?.volumeId, VOL)
    assert.equal(parseOnboardingDoc(JSON.parse(JSON.stringify({ version: 1, devices: [next] })))[0].volumeId, VOL)
    assert.equal(noteUsbIdentity(next!, f({ usb: APPLE(0x1260, 'B1') })), null, 'nothing new the second time')
  })
  test('a drive id that is really the serial, or none, is never noted and never clears the one there', () => {
    for (const driveId of ['usb:B1|100000000000|', null]) assert.equal(noteUsbIdentity(noted(), f({ usb: APPLE(0x1260, 'B1'), driveId })), null)
  })
  test('same drive, same size, same kind of iPod: it is that iPod', () => {
    assert.equal(knownByItsDrive(f(), noted()), true)
    assert.equal(sameBodyAsNoted(f(), noted()), true)
    assert.equal(healthBlindRefusal(f(), { ...noted(), serial: 'B1', serialSource: 'usb' }), null)
  })
  test('anything that differs or can’t be read: not known', () => {
    const no: Array<[string, Partial<IpodDeviceFacts>]> = [
      ['another drive', { driveId: 'FFFF2C3D-0000-3000-8000-00000000261C|100000000000' }], ['no drive id', { driveId: null }],
      ['another size', { totalBytes: 2e11 }], ['another kind', { usb: APPLE(0x1262, null) }], ['USB silent', { usb: null }],
      ['not an iPod', { usb: { vendor: 'Generic', vendorId: 0x090c, productId: 0x1260, serial: null } }],
      ['another ID file', { marker: marker('list-b', 'Other') }], ['a serial was read and it is another body', { usb: APPLE(0x1260, 'B2') }],
    ]
    for (const [why, over] of no) assert.equal(knownByItsDrive(f(over), noted()), false, why)
    assert.equal(knownByItsDrive(f(), rec({ usbSerial: 'B1', usbProductId: 0x1260 })), false, 'no drive on record')
    assert.equal(knownByItsDrive(f(), { ...noted(), released: true }), false)
    // The one Classic being tried is tried by its number: without it, unplug and plug in again.
    assert.equal(knownByItsDrive(f(), { ...noted(), hardware: 'classic' }), false)
  })
})

describe('"already synced" holds only for the body on record', () => {
  test('no USB serial noted yet, or the same one: yes; another body: no', () => {
    assert.equal(sameBodyAsNoted({ sysInfo: null, usb: APPLE(0x1204, 'B1') }, rec({})), true)
    assert.equal(sameBodyAsNoted({ sysInfo: null, usb: APPLE(0x1204, 'b1') }, rec({ usbSerial: 'B1' })), true)
    assert.equal(sameBodyAsNoted({ sysInfo: null, usb: APPLE(0x1204, 'B2') }, rec({ usbSerial: 'B1' })), false)
    assert.equal(sameBodyAsNoted({ sysInfo: null, usb: null }, rec({ usbSerial: 'B1' })), false)
  })
})
