/**
 * The one iPod Classic being tried (Brief 270 F): the file that names it, and the question
 * "is the iPod plugged in that one?". Every id here is made up.
 *
 * Through set-up and through a real sync: ipod-onboarding-ipc.test.ts, ipod-sync-refusals.test.ts.
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { tempDir } from './temp-dirs.ts'
import { CLASSIC_TRIAL_FILE, readClassicTrial } from '../ipod-classic-trial.ts'
import { classicOnTrial } from '../../common/ipod-signing-key.ts'
import { CLASSIC_ON_TRIAL, IPOD_CAPABILITIES, songListRequirementUnmet } from '../../common/ipod-capabilities.ts'
import { ipodModelDecision, parseSysInfo, type IpodUsbFacts } from '../../common/ipod-onboarding.ts'

const GUID = '00A1B2C3D4E5F607'
const OTHER = '00A1B2C3D4E5F608'
const usb = (productId: number | null, serial: string | null): IpodUsbFacts => ({ vendor: 'Apple Inc.', vendorId: 0x05ac, productId, serial })
const CLASSIC = { sysInfo: null, usb: usb(0x1261, GUID) }

describe('the file that names the Classic', () => {
  test('it lives outside the repo, in this Mac’s own settings folder', () => {
    assert.equal(CLASSIC_TRIAL_FILE, join(homedir(), '.config', 'jaketunes', 'classic-validation'))
  })
  test('one ID number, in either case, with "0x" or spaces around it: read as 16 upper-case digits', async () => {
    const dir = await tempDir('jt-classic-trial-')
    for (const text of [GUID, `${GUID}\n`, `  0x${GUID.toLowerCase()}  \n`]) {
      await writeFile(join(dir, 'f'), text)
      assert.equal(await readClassicTrial(join(dir, 'f')), GUID, JSON.stringify(text))
    }
  })
  test('anything else is "off": no file, a folder, an empty file, a word, 15 or 17 digits, two numbers, sixteen zeros', async () => {
    const dir = await tempDir('jt-classic-trial-')
    assert.equal(await readClassicTrial(join(dir, 'missing')), null)
    await mkdir(join(dir, 'folder'))
    assert.equal(await readClassicTrial(join(dir, 'folder')), null)
    for (const text of ['', '\n', 'on', 'apply', 'true', GUID.slice(1), `${GUID}0`, `${GUID}\n${OTHER}`, `${GUID} ${OTHER}`, '0000000000000000', `classic=${GUID}`]) {
      await writeFile(join(dir, 'f'), text)
      assert.equal(await readClassicTrial(join(dir, 'f')), null, JSON.stringify(text))
    }
  })
  // Every iPod's sync waits on this answer, so it must always come.
  test('a pipe at the path is "off" and answers at once; so is a file far too big to be one ID number', async () => {
    const dir = await tempDir('jt-classic-trial-')
    execFileSync('/usr/bin/mkfifo', [join(dir, 'pipe')])
    const answered = await Promise.race([readClassicTrial(join(dir, 'pipe')), new Promise((r) => setTimeout(() => r('never answered'), 3000))])
    assert.equal(answered, null)
    await writeFile(join(dir, 'big'), `${GUID}\n${' '.repeat(5000)}`)
    assert.equal(await readClassicTrial(join(dir, 'big')), null)
  })
})

describe('is the iPod plugged in the one named?', () => {
  test('a Classic by USB whose ID number is the one named: yes', () => {
    assert.equal(classicOnTrial(CLASSIC, GUID), true)
    assert.equal(classicOnTrial(CLASSIC, GUID.toLowerCase()), true)
    assert.equal(classicOnTrial({ sysInfo: parseSysInfo(`ModelNumStr: MB029\nFirewireGuid: 0x${GUID}\n`), usb: null }, GUID), true)
  })
  test('no trial, or a name that is not an ID number: no', () => {
    for (const trial of [null, undefined, '', 'on', GUID.slice(1)]) assert.equal(classicOnTrial(CLASSIC, trial), false, String(trial))
  })
  test('another Classic: no', () => {
    assert.equal(classicOnTrial(CLASSIC, OTHER), false)
    assert.equal(classicOnTrial({ sysInfo: null, usb: usb(0x1261, OTHER) }, GUID), false)
  })
  test('the named number on an iPod that is not a Classic: no', () => {
    assert.equal(classicOnTrial({ sysInfo: null, usb: usb(0x1205, GUID) }, GUID), false)
    assert.equal(classicOnTrial({ sysInfo: null, usb: usb(null, GUID) }, GUID), false)
    assert.equal(classicOnTrial({ sysInfo: null, usb: null }, GUID), false)
  })
  test('a Classic whose ID number can’t be read cleanly: no', () => {
    assert.equal(classicOnTrial({ sysInfo: null, usb: usb(0x1261, null) }, GUID), false)
    assert.equal(classicOnTrial({ sysInfo: null, usb: { vendor: 'Apple Inc.', productId: 0x1261, serial: GUID } }, GUID), false, 'no vendor id on record')
    assert.equal(classicOnTrial({ sysInfo: parseSysInfo(`ModelNumStr: MB029\nFirewireGuid: 0x${OTHER}\n`), usb: usb(0x1261, GUID) }, GUID), false, 'SysInfo and USB disagree')
  })
})

describe('the model decision', () => {
  test('as shipped a Classic is refused; on trial it is let through', () => {
    assert.match(ipodModelDecision(CLASSIC).refusal ?? '', /iPod Classic/)
    assert.match(ipodModelDecision({ ...CLASSIC, classicOnTrial: false }).refusal ?? '', /iPod Classic/)
    assert.deepEqual(ipodModelDecision({ ...CLASSIC, classicOnTrial: true }), { hardware: 'classic', support: 'supported', refusal: null })
  })
  test('"on trial" lets nothing through that does not say it is a Classic now', () => {
    // On record as a Classic, the iPod naming nothing today: still refused.
    assert.match(ipodModelDecision({ sysInfo: null, usb: null, recorded: 'classic', classicOnTrial: true }).refusal ?? '', /iPod Classic/)
    // Another kind keeps its own answer.
    const mini = { sysInfo: parseSysInfo('BoardHwName: iPod Q22B\nModelNumStr: M9803\n'), usb: null }
    assert.deepEqual(ipodModelDecision({ ...mini, classicOnTrial: true }), ipodModelDecision(mini))
    const unverified = { sysInfo: null, usb: usb(0x1262, GUID) }
    assert.deepEqual(ipodModelDecision({ ...unverified, classicOnTrial: true }), ipodModelDecision(unverified))
  })
})

describe('what ships', () => {
  test('the table still says a Classic’s signature is not written, so every Classic is refused without the file', () => {
    assert.deepEqual(IPOD_CAPABILITIES.classic.database.songListSignature, { scheme: 'hash58', implemented: false })
    assert.equal(IPOD_CAPABILITIES.classic.support, 'unsupported')
    assert.equal(songListRequirementUnmet('classic'), true)
  })
  test('the trial’s row differs from the shipped one only in that the signature is written', () => {
    const { database: trialDb, ...trialRest } = CLASSIC_ON_TRIAL
    const { database: _shippedDb, ...shippedRest } = IPOD_CAPABILITIES.classic
    assert.deepEqual(trialRest, shippedRest)
    assert.deepEqual(trialDb, { songListSignature: { scheme: 'hash58', implemented: true } })
    assert.equal(CLASSIC_ON_TRIAL.fullSync, false)
    assert.deepEqual(CLASSIC_ON_TRIAL.limits, { maxSongs: 65534, maxFileGb: 4 })
  })
  test('nothing in the repo makes the file, and no environment variable stands in for it', () => {
    const root = join(import.meta.dirname, '..', '..', '..')
    const hits: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name === '.git' || name === 'out' || name === 'dist' || name === '__tests__') continue
        const p = join(dir, name)
        if (statSync(p).isDirectory()) walk(p)
        else if (/\.(ts|tsx|mts|js|mjs|sh|py|json|plist|ya?ml)$/.test(name) && readFileSync(p, 'utf-8').includes('classic-validation')) hits.push(p.slice(root.length + 1))
      }
    }
    for (const top of ['src', 'scripts', 'core', 'tools', 'deploy', '.github']) { try { walk(join(root, top)) } catch { /* not in this repo */ } }
    assert.deepEqual(hits, ['src/main/ipod-classic-trial.ts'])
    const src = readFileSync(join(root, 'src/main/ipod-classic-trial.ts'), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '')
    assert.doesNotMatch(src, /process\.env|writeFile|mkdir/)
  })
})
