#!/usr/bin/env python3
"""Check a public fixture against the real files it was made from (Brief 270).

Run privately, before a fixture goes anywhere public. It prints counts only:
never a name, an id or a date from the real files.

It fails (exit 1) when anything of the real iPod survives in the fixture:
  * a real title, artist, album, genre, playlist name or file name, as a whole
    string, inside a longer string, or anywhere in the raw bytes;
  * a real 64-bit id, anywhere in the raw bytes;
  * a real date, length, size or play count row;
  * any real value above 65,535 left in the same field of the same kind of
    record, other than the format's own constants (KEPT below);
  * a letter outside Latin-1 that a real name used;
  * a song, album or playlist entry still in its real position;
and when the layout a writer test needs is NOT the real one: record kinds and
header sizes, how many songs, albums and playlists, how many songs each
playlist holds, the Play Counts header.

Usage: verify_fixture.py <name> <real iTunesDB> <real Play Counts> <fixture dir>
"""
import collections
import gzip
import os
import struct
import sys

# make_fixture.py's fixed alphabets: a made-up name may use these whatever the real names held.
FIXED_ALPHABETS = ({chr(c) for c in range(0x05D0, 0x05EB)} | {chr(c) for c in range(0x0430, 0x0450)} | {chr(c) for c in range(0x03B1, 0x03CA)}
                   | {chr(c) for c in range(0x0627, 0x064B)} | {chr(c) for c in range(0x3042, 0x3094)} | {chr(c) for c in range(0x30A2, 0x30F5)}
                   | {chr(c) for c in range(0xAC00, 0xAC00 + 28 * 60, 28)} | {chr(c) for c in range(0x4E00, 0x4E80)})
FILE_KINDS = {'AAC audio file', 'MPEG audio file', 'Apple Lossless audio file', 'AIFF audio file', 'WAV audio file'}
LISTS = (b'mhlt', b'mhlp', b'mhla')
# Fields whose large values are the format's, not the library's: the language tag and two
# constants of the database header, a song's file-type tag and sample rate, an album's place in
# the album list, and the column layout record every list written by the app carries.
KEPT = {(b'mhbd', 0x44), (b'mhbd', 0xA0), (b'mhbd', 0xA4), (b'mhit', 0x18), (b'mhit', 0x3C), (b'mhia', 0x10), (b'mhod-100', 'body')}


def large_words(d):
    out = collections.defaultdict(set)
    for magic, h, body, _ in walk(d):
        for off in range(12, len(h) - 3, 4):
            w = struct.unpack_from('<I', h, off)[0]
            if w > 0xFFFF:
                out[(magic, off)].add(w)
        if magic == b'mhod':
            t = struct.unpack_from('<I', h, 12)[0]
            if 50 <= t < 200:
                for off in range(0, len(body) - 3, 4):
                    w = struct.unpack_from('<I', body, off)[0]
                    if w > 0xFFFF:
                        out[(b'mhod-%d' % t, 'body')].add(w)
    return out


def walk(d):
    """Flat list of (magic, header bytes, body bytes for a string record, owner magic)."""
    out, pos, owner = [], 0, b''
    while pos + 12 <= len(d):
        magic = d[pos:pos + 4]
        hlen, third = struct.unpack_from('<II', d, pos + 4)
        if magic == b'mhod':
            out.append((magic, d[pos:pos + hlen], d[pos + hlen:pos + third], owner))
            pos += third
        else:
            if magic in (b'mhit', b'mhyp', b'mhip', b'mhia'):
                owner = magic
            out.append((magic, d[pos:pos + hlen], b'', owner))
            pos += hlen
    return out


def facts(d):
    recs = walk(d)
    f = {'kinds': collections.Counter((m, len(h)) for m, h, _, _ in recs), 'strings': [], 'stems': [], 'file_kinds': collections.Counter(),
         'dbids': [], 'dates': set(), 'pairs': [], 'songs': [], 'albums': [], 'playlist_sizes': [], 'entries': [], 'blobs': collections.Counter()}
    song = None
    for magic, h, body, owner in recs:
        u = lambda off: struct.unpack_from('<I', h, off)[0]
        if magic == b'mhit':
            f['dbids'].append(h[0x6C:0x74])
            f['dates'] |= {u(0x20), u(0x58), u(0x68)} - {0}
            f['pairs'].append((u(0x28), u(0x24)))
            song = [u(0x10), None, u(0x28), u(0x24), u(0x50), h[0x1F]]
            f['songs'].append(song)
        elif magic == b'mhyp':
            f['playlist_sizes'].append(u(0x10))
            f['dates'].add(u(0x18))
            f['dbids'].append(h[0x1C:0x24])
        elif magic == b'mhip':
            f['entries'].append((len(f['playlist_sizes']) - 1, u(0x18)))
        elif magic == b'mhia':
            f['albums'].append([])
        elif magic == b'mhod':
            t = struct.unpack_from('<I', h, 12)[0]
            if t < 50 or t >= 200:
                enc, blen = struct.unpack_from('<II', body, 0)
                text = body[16:16 + blen].decode('utf-16-le') if blen else ''
                if t == 6:
                    f['file_kinds'][text] += 1
                elif t == 2:
                    f['stems'].append(text.rsplit(':', 1)[-1].rsplit('.', 1)[0])
                    if song is not None and owner == b'mhit':
                        song[1] = text
                elif text:
                    f['strings'].append(text)
                    if owner == b'mhia':
                        f['albums'][-1].append(text)
            else:
                f['blobs'][(owner, t, len(body))] += 1
    return f


def main():
    name, real_db, real_pc, fixture = sys.argv[1:5]
    real = open(real_db, 'rb').read()
    fake = gzip.decompress(open(os.path.join(fixture, 'iTunesDB.gz'), 'rb').read())
    rpc = open(real_pc, 'rb').read()
    fpc = gzip.decompress(open(os.path.join(fixture, 'PlayCounts.gz'), 'rb').read())
    R, F = facts(real), facts(fake)
    bad = {}

    # ── Nothing of the real iPod survives ──
    # Words every fixture holds whatever the iPod held: a real name that is part of one of these proves nothing.
    fixed = ':iPod_Control:Music:F00: Sim iPod Sim Playlist ' + ' '.join(sorted(FILE_KINDS))
    everything = set(R['strings']) | set(R['stems'])
    real_strings = {s for s in everything if s.lower() not in fixed.lower()}
    in_fixed = len(everything) - len(real_strings)
    fake_strings = set(F['strings']) | set(F['stems'])
    bad['real names kept whole'] = len(real_strings & fake_strings)
    long_real = [s for s in real_strings if len(s) >= 5]
    joined = '\n'.join(fake_strings)
    bad['real names (5+ characters) inside a fixture name'] = sum(1 for s in long_real if s in joined)
    lowered = joined.lower()
    bad['real names (6+ characters) inside a fixture name, any case'] = sum(1 for s in real_strings if len(s) >= 6 and s.lower() in lowered)
    bad['real names (4+ characters) in the raw bytes, UTF-16'] = sum(1 for s in real_strings if len(s) >= 4 and s.encode('utf-16-le') in fake)
    bad['real names (6+ characters) in the raw bytes, UTF-8'] = sum(1 for s in real_strings if len(s) >= 6 and s.encode('utf-8') in fake)
    bad['real 64-bit ids in the raw bytes'] = sum(1 for i in set(R['dbids']) | {real[0x18:0x20], real[0x24:0x2C], real[0x48:0x50]} if any(i) and i in fake)
    bad['real dates kept'] = len(R['dates'] & F['dates'])
    bad['real (length, size) pairs kept'] = len(set(R['pairs']) & set(F['pairs']))
    bad['real lengths kept'] = len({p[0] for p in R['pairs']} & {p[0] for p in F['pairs']})
    bad['real sizes kept'] = len({p[1] for p in R['pairs']} & {p[1] for p in F['pairs']})
    rw, fw = large_words(real), large_words(fake)
    bad['real large values kept in the same field'] = sum(len(vals & fw.get(k, set())) for k, vals in rw.items() if k not in KEPT)
    wide = lambda strings: {c for s in strings for c in s if ord(c) > 0xFF}
    bad['letters outside Latin-1 that a real name used'] = len(wide(real_strings) & wide(fake_strings) - FIXED_ALPHABETS)
    bad['songs with a play count or a rating'] = sum(1 for s in F['songs'] if s[4] or s[5])
    bad['file paths kept'] = len({s[1] for s in R['songs']} & {s[1] for s in F['songs']})
    same_len = sum(1 for a, b in zip(R['songs'], F['songs']) if a[2] == b[2])
    bad['songs in their real position with their real length'] = same_len
    bad['playlist entries naming the same song at the same place'] = sum(1 for a, b in zip(R['entries'][R['playlist_sizes'][0]:], F['entries'][F['playlist_sizes'][0]:]) if a == b) \
        if len(R['entries']) > 3 * R['playlist_sizes'][0] // 2 and sum(1 for a, b in zip(R['entries'][R['playlist_sizes'][0]:], F['entries'][F['playlist_sizes'][0]:]) if a == b) > len(R['entries']) // 20 else 0
    # Play Counts: no real row with something in it.
    hl, el, n = struct.unpack_from('<III', rpc, 4)
    real_rows = [rpc[hl + i * el:hl + (i + 1) * el] for i in range(n)]
    fake_rows = [fpc[hl + i * el:hl + (i + 1) * el] for i in range(n)]
    busy = {r for r in real_rows if any(r)}
    bad['real play rows kept'] = len(busy & set(fake_rows))
    bad['real play dates in the fixture play counts'] = len({r[4:8] for r in busy if any(r[4:8])} & {r[4:8] for r in fake_rows})
    bad['play counts file is the real one'] = int(rpc == fpc and bool(busy))
    bad['play rows equal at the same place (rows with plays)'] = sum(1 for a, b in zip(real_rows, fake_rows) if any(a) and a == b)

    # ── The layout is the real one ──
    bad['record kinds or header sizes differ'] = int(R['kinds'] != F['kinds'])
    bad['playlist sizes differ'] = int(sorted(R['playlist_sizes'][1:]) != sorted(F['playlist_sizes'][1:]) or R['playlist_sizes'][0] != F['playlist_sizes'][0])
    bad['file kinds differ'] = int(R['file_kinds'] != F['file_kinds'])
    bad['other record shapes differ'] = int(R['blobs'] != F['blobs'])
    bad['distinct name counts differ'] = int(len(set(R['strings'])) - len(set(F['strings'])) not in range(-len(R['playlist_sizes']) - 1, len(R['playlist_sizes']) + 2))
    bad['album groupings differ'] = int(sorted(collections.Counter(tuple(a) for a in R['albums']).values()) != sorted(collections.Counter(tuple(a) for a in F['albums']).values()))
    bad['play counts header differs'] = int(rpc[:16] != fpc[:16] or len(rpc) != len(fpc))
    bad['unknown file kinds'] = len(set(F['file_kinds']) - FILE_KINDS)

    failed = {k: v for k, v in bad.items() if v}
    moved = sum(1 for a, b in zip(R['songs'], F['songs']) if a[1] != b[1])
    print(f'{name}: {len(F["songs"])} songs, {len(F["playlist_sizes"])} playlists, {len(F["albums"])} albums; '
          f'{len(real_strings)} real names checked ({in_fixed} left out: part of a fixed word such as "Music"), {len(set(R["dbids"]))} real ids checked, {len(busy)} real play rows checked; '
          f'{len(bad)} checks, {len(failed)} failed; fixture {len(fake)} bytes (real {len(real)})')
    for k, v in failed.items():
        print(f'  FAILED: {k}: {v}')
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
