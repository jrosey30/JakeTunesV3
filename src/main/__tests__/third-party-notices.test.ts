/**
 * Other people's notices ship inside every build (Brief 270 D; Jake, 2026-12-10: "Ensure the
 * original open-source license notices are included in future binary distributions").
 *
 * The song-list signature is a port of libgpod's itdb_hash58.c, whose licence asks that its
 * notice travel with binary copies. The Python file ships as source and carries it; the checker
 * is compiled, and a compiler drops comments. So the notice is a file of its own, packed into
 * the app, and this test fails if the file, its text or the packing rule goes away.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = (rel: string) => fileURLToPath(new URL(`../../../${rel}`, import.meta.url))
const flat = (s: string) => s.replace(/[|*]/g, ' ').replace(/\s+/g, ' ').trim()

const NOTICE_PARTS = [
  'Copyright (C) 2007 Christophe Fergeau <teuf@gnome.org>',
  'Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:',
  '1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.',
  '2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.',
  '3. The name of the author may not be used to endorse or promote products derived from this software without specific prior written permission.',
  'THIS SOFTWARE IS PROVIDED BY THE AUTHOR ``AS IS\'\' AND ANY EXPRESS OR IMPLIED WARRANTIES',
  'EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.',
]

test('the notices file holds libgpod’s notice in full', () => {
  const text = flat(readFileSync(root('THIRD-PARTY-NOTICES.txt'), 'utf-8'))
  for (const part of NOTICE_PARTS) assert.ok(text.includes(part), part)
})

test('every build packs the notices file', () => {
  const pkg = JSON.parse(readFileSync(root('package.json'), 'utf-8')) as { build: { extraResources: Array<{ from: string; to: string }> } }
  assert.ok(pkg.build.extraResources.some((r) => r.from === 'THIRD-PARTY-NOTICES.txt' && r.to === 'THIRD-PARTY-NOTICES.txt'))
})

test('both ported files still carry the notice in their source', () => {
  for (const rel of ['core/ipod_hash58.py', 'src/main/ipod-hash58.ts']) {
    const text = flat(readFileSync(root(rel), 'utf-8'))
    for (const part of NOTICE_PARTS.slice(0, 5)) assert.ok(text.includes(part), `${rel}: ${part}`)
  }
})
