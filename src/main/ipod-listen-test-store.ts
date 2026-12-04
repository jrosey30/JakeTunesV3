/**
 * The five-song test's record (rules: common/ipod-listen-test.ts), one file in the iPod's own
 * state dir. Written by the sync that put the test songs on, and by Jake's answer; nothing else.
 *
 * "Clean" also writes the format into the iPod's profile (verifiedFormats), under the key a sync
 * reads: its serial from the set-up record, else the id in its ID file. A seeded profile (Gen 1's
 * MP3 320) is stored as it is, plus the format, so the answer can't change what the iPod gets.
 */
import { readFile } from 'fs/promises'
import { join } from 'path'
import { writeJsonAtomic } from './atomic-write.ts'
import { profileStorePath, updateProfileStore } from './ipod-audio-profiles.ts'
import { resolveIpodAudioProfile, serialProfileKey, type IpodRef } from '../common/ipod-audio-format.ts'
import { LISTEN_TEST_FILE, LISTEN_TEST_PENDING, parseListenTest, type ListenTestRecord } from '../common/ipod-listen-test.ts'
import { readLastSync } from './ipod-onboarding.ts'

export async function readListenTest(ipodStateDir: string): Promise<ListenTestRecord | null> {
  try {
    return parseListenTest(JSON.parse(await readFile(join(ipodStateDir, LISTEN_TEST_FILE), 'utf-8')))
  } catch {
    return null
  }
}

export async function writeListenTest(ipodStateDir: string, rec: ListenTestRecord): Promise<void> {
  await writeJsonAtomic(join(ipodStateDir, LISTEN_TEST_FILE), rec)
}

/**
 * Jake's answer. 'clean' adds the format to the profile's verifiedFormats first; the record is
 * written only once that is saved, so a failure leaves the question open, never half-answered.
 */
export async function answerListenTest(a: {
  stateDir: string
  ipodStateDir: string
  ref: IpodRef
  answer: 'clean' | 'off' | null
  now: string
}): Promise<{ ok: true; record: ListenTestRecord } | { ok: false; error: string }> {
  const rec = await readListenTest(a.ipodStateDir)
  if (!rec) return { ok: false, error: 'There’s no test on this iPod to answer.' }
  if (a.answer === 'clean') {
    const key = serialProfileKey(a.ref.serial) ?? a.ref.deviceId ?? null
    if (!key) return { ok: false, error: 'This iPod hasn’t been set up yet.' }
    const written = await updateProfileStore(profileStorePath(a.stateDir), (store) => {
      const cur = resolveIpodAudioProfile(store, a.ref)
      if (!cur || cur.codec !== rec.codec) return null
      if (cur.verifiedFormats?.includes(rec.codec)) return null
      const next = { ...store }
      for (const k of [a.ref.deviceId, serialProfileKey(a.ref.serial)]) if (k && k !== key) delete next[k]
      next[key] = { ...cur, verifiedFormats: [...(cur.verifiedFormats ?? []), rec.codec] }
      return next
    })
    if (!written.ok) return { ok: false, error: `Couldn’t save that on this Mac (${written.reason}).` }
    const now = resolveIpodAudioProfile(written.store, a.ref)
    if (!now || now.codec !== rec.codec) return { ok: false, error: 'This iPod’s format changed since the test. Sync again to test it.' }
  }
  const record: ListenTestRecord = { ...rec, answer: a.answer }
  // A pending record (its tie to the sync didn't save) is tied now, to the sync Jake listened to.
  if (record.syncedAt.startsWith(LISTEN_TEST_PENDING)) {
    const last = await readLastSync(a.ipodStateDir)
    if (last?.sealed && last.at) record.syncedAt = last.at
  }
  if (a.answer) record.answeredAt = a.now
  else delete record.answeredAt
  await writeJsonAtomic(join(a.ipodStateDir, LISTEN_TEST_FILE), record)
  return { ok: true, record }
}
