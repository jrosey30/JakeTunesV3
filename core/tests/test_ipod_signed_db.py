#!/usr/bin/env python3
"""The signed song list an iPod classic needs (core/ipod_signed_db.py).

    python3 core/tests/test_ipod_signed_db.py

The signature is checked against core/tools/itdb_verify.py's own version of it,
which shares no code with the writer, and against one worked out on an iPod's
real id. Nothing here reads a file the writer under test made in another run.
"""
import copy
import json
import os
import struct
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
CORE = os.path.dirname(HERE)
sys.path.insert(0, CORE)
sys.path.insert(0, os.path.join(CORE, 'tools'))
import db_reader as R  # noqa: E402
import ipod_signed_db as S  # noqa: E402
import itdb_verify as V  # noqa: E402

GUID = '000A27002138B0A8'
OTHER = '000A27002138B0A9'
fails = []


def check(name, ok, got=None):
    print(f"  {'ok  ' if ok else 'FAIL'} {name}" + ('' if ok else f'   got {got!r}'))
    if not ok:
        fails.append(name)


def songs(n=7):
    out = []
    for i in range(n):
        out.append({'id': 500 + i * 3, 'title': f'Söng “{i}” – Ten’s', 'artist': 'The Band' if i % 2 else 'עברית', 'album': f'Album {i % 3}',
                    'genre': 'Rock', 'year': 1990 + i, 'duration': 200000 + i, 'trackNumber': i + 1, 'trackCount': n, 'discNumber': 1,
                    'fileSize': 5_000_000 + i, 'bitrate': 256, 'sampleRate': 44100, 'playCount': i, 'rating': 20 * (i % 6),
                    'dateAdded': '2026-01-02', 'path': f':iPod_Control:Music:F0{i}:S{i}.' + ('mp3' if i == 3 else 'm4a')})
    return out


def write(tracks, playlists, guid=GUID, extra=()):
    d = tempfile.mkdtemp(prefix='jt-signed-')
    out = os.path.join(d, 'iTunesDB')
    args = [sys.executable, os.path.join(CORE, 'db_reader.py'), '--write', out, *extra]
    with open(out + '.template', 'wb') as f:   # an empty iTunesDB, what a fresh iPod starts from
        f.write(struct.pack('<4sIIII', b'mhbd', 104, 292, 0, 0).ljust(20, b'\0') + struct.pack('<I', 1).ljust(84, b'\0')
                + struct.pack('<4sIII', b'mhsd', 96, 188, 1).ljust(96, b'\0') + struct.pack('<4sII', b'mhlt', 92, 0).ljust(92, b'\0'))
    args += ['--template', out + '.template']
    if guid is not None:
        args += ['--sign-guid', guid]
    p = subprocess.run(args, input=json.dumps({'tracks': tracks, 'playlists': playlists, 'masterName': 'My Classic'}),
                       capture_output=True, text=True)
    return p, out


def lists(db):
    """{section type: [(master, [song ids])]} straight from the bytes."""
    u = lambda o: struct.unpack_from('<I', db, o)[0]  # noqa: E731
    out, pos = {}, u(4)
    while pos < len(db):
        kind = u(pos + 12)
        if kind in (2, 3):
            p = pos + u(pos + 4)
            count, p, found = u(p + 8), p + u(p + 4), []
            for _ in range(count):
                end, master = p + u(p + 8), db[p + 0x14] & 1
                q, ids = p + u(p + 4), []
                while q < end:
                    if db[q:q + 4] == b'mhip':
                        ids.append(u(q + 0x18))
                    q += u(q + 8)
                found.append((master, ids))
                p = end
            out[kind] = found
        pos += u(pos + 8)
    return out


print('1. the signature')
table1, table2 = V.aes_sbox()
check('the writer\'s tables are the AES S-box and its inverse', (list(S.TABLE1), list(S.TABLE2)) == (table1, table2))
blob = bytearray(os.urandom(4096))
blob[:4] = b'mhbd'
for g in (GUID, OTHER, 'FFFFFFFFFFFFFFFF', '0001000200030004'):
    b = bytearray(blob)
    S.sign(b, S.parse_guid(g))
    check(f'{g}: the checker\'s own signature agrees', bytes(b[0x58:0x6C]) == V.signature_of(bytes(b), g))
    check(f'{g}: only the hash field and the scheme changed', all(x == y for i, (x, y) in enumerate(zip(b, blob)) if i not in range(0x58, 0x6C) and i not in (0x30, 0x31)))
for bad in ('', 'C', None, '0' * 16, '000A27002138B0A', '000A27002138B0AG', GUID + '00'):
    try:
        S.parse_guid(bad)
        check(f'id {bad!r} refused', False)
    except S.BadGuid:
        check(f'id {bad!r} refused', True)

print('\n2. a whole list')
tracks = songs()
ids = [t['id'] for t in tracks]
p, out = write(tracks, [{'name': 'Mine', 'trackIds': [ids[4], ids[0]]}, {'name': 'Gone', 'trackIds': [99999]}])
check('written', p.returncode == 0, p.stderr)
db = open(out, 'rb').read()
r = V.verify(out, None, len(tracks), GUID)
check('the checker passes it', r.ok(), r.errors)
check('...and not for another iPod', not V.verify(out, None, len(tracks), OTHER).ok())
for at in (0x200, len(db) // 2, len(db) - 5):
    bent = bytearray(db)
    bent[at] ^= 1
    f = out + '.bent'
    open(f, 'wb').write(bent)
    check(f'one byte changed at {at}: refused', not V.verify(f, None, None, GUID).ok())
got = lists(db)
order = {i: n for n, i in enumerate(range(S.FIRST_TRACK_ID, S.FIRST_TRACK_ID + len(tracks)))}
for kind in (2, 3):
    check(f'section {kind}: one master, holding every song', [m for m, _ in got[kind]] .count(1) == 1 and sorted(got[kind][0][1]) == sorted(order), got.get(kind))
    check(f'section {kind}: the playlists, in their own order', [[order[i] for i in x] for m, x in got[kind][1:]] == [[4, 0], []], got[kind])
back = R.parse_itunesdb(out) if hasattr(R, 'parse_itunesdb') else None
if back:
    check('db_reader reads it back', len(back['tracks']) == len(tracks), len(back['tracks']))
    check('title folded for the iPod, Hebrew kept', back['tracks'][0]['title'] == 'Söng "0" - Ten\'s' and back['tracks'][0]['artist'] == 'עברית', back['tracks'][0])

print('\n3. no id, no list')
for bad in ('', 'C', '0' * 16):
    p, out2 = write(tracks, [], guid=bad)
    check(f'--sign-guid {bad!r}: nothing written', p.returncode != 0 and not os.path.exists(out2), p.stderr)

print('\n4. every other iPod')
p, plain = write(tracks, [{'name': 'Mine', 'trackIds': ids[:2]}], guid=None)
check('written', p.returncode == 0, p.stderr)
check('not signed', struct.unpack_from('<H', open(plain, 'rb').read(), 0x30)[0] == 0)
r = V.verify(plain, None, len(tracks))
check('the checker passes it as it always has', r.ok(), r.errors)
check('the checker refuses it for a classic', not V.verify(plain, None, None, GUID).ok())

print(f"\n{'ALL PASS' if not fails else str(len(fails)) + ' FAILED: ' + '; '.join(fails)}")
sys.exit(1 if fails else 0)
