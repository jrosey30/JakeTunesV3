import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'

/** Finds a box by name among the siblings between two offsets. */
const finder = (file: Buffer, path: string) => (start: number, end: number, name: string): { pos: number; end: number } => {
  let pos = start
  while (pos + 8 <= end) {
    const size = file.readUInt32BE(pos)
    if (file.toString('latin1', pos + 4, pos + 8) === name) return { pos, end: pos + size }
    pos += size
  }
  throw new Error(`no ${name} in ${path}`)
}

/** Adds ----:com.apple.iTunes:iTunSMPB to an ffmpeg-made m4a (moov last, so no
 *  offsets move), the way iTunes writes it. */
export function addSmpb(path: string, priming: number, padding: number, frames: number): void {
  const hex = (v: number, w: number): string => v.toString(16).toUpperCase().padStart(w, '0')
  const value = ` 00000000 ${hex(priming, 8)} ${hex(padding, 8)} ${hex(frames, 16)} 00000000 00000000 00000000 00000000 00000000 00000000 00000000 00000000`
  const box = (name: string, ...parts: Buffer[]): Buffer => {
    const body = Buffer.concat(parts)
    const h = Buffer.alloc(8)
    h.writeUInt32BE(8 + body.length, 0)
    h.write(name, 4, 'latin1')
    return Buffer.concat([h, body])
  }
  const zero4 = Buffer.alloc(4)
  const dataHead = Buffer.alloc(8)
  dataHead.writeUInt32BE(1, 0)
  const tag = box('----',
    box('mean', zero4, Buffer.from('com.apple.iTunes')),
    box('name', zero4, Buffer.from('iTunSMPB')),
    box('data', dataHead, Buffer.from(value)))
  const file = readFileSync(path)
  // moov -> udta -> meta -> ilst, growing each on the way out.
  const find = finder(file, path)
  const moov = find(0, file.length, 'moov')
  assert.equal(moov.end, file.length, 'fixture: moov is last')
  const udta = find(moov.pos + 8, moov.end, 'udta')
  const meta = find(udta.pos + 8, udta.end, 'meta')
  const ilst = find(meta.pos + 12, meta.end, 'ilst')
  for (const a of [moov, udta, meta, ilst]) file.writeUInt32BE(file.readUInt32BE(a.pos) + tag.length, a.pos)
  writeFileSync(path, Buffer.concat([file.subarray(0, ilst.end), tag, file.subarray(ilst.end)]))
}

/**
 * Rewrites the sound track's sample table (stts) so it totals `total` samples: whole
 * 1024-frame packets, then the real remainder. ffmpeg's encoder wrote that itself up to
 * 8.1; 9.1 rounds the last packet up and says the length in the edit list only. Set here,
 * what a fixture declares doesn't depend on the ffmpeg that made it. Moov last, as above.
 */
export function setSampleTotal(path: string, total: number): void {
  const file = readFileSync(path)
  const find = finder(file, path)
  const parents = [find(0, file.length, 'moov')]
  assert.equal(parents[0].end, file.length, 'fixture: moov is last')
  for (const name of ['trak', 'mdia', 'minf', 'stbl']) {
    const up = parents[parents.length - 1]
    parents.push(find(up.pos + 8, up.end, name))
  }
  const stbl = parents[parents.length - 1]
  const old = find(stbl.pos + 8, stbl.end, 'stts')
  let packets = 0
  for (let at = old.pos + 16; at < old.end; at += 8) packets += file.readUInt32BE(at)
  const last = total - (packets - 1) * 1024
  assert.ok(last > 0 && last <= 1024, `fixture: ${total} samples end in the last of ${packets} packets`)
  const stts = Buffer.alloc(32)
  stts.writeUInt32BE(32, 0)
  stts.write('stts', 4, 'latin1')
  ;[2, packets - 1, 1024, 1, last].forEach((v, i) => stts.writeUInt32BE(v, 12 + i * 4))
  const grown = stts.length - (old.end - old.pos)
  for (const a of parents) file.writeUInt32BE(file.readUInt32BE(a.pos) + grown, a.pos)
  writeFileSync(path, Buffer.concat([file.subarray(0, old.pos), stts, file.subarray(old.end)]))
}
