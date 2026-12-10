"""What the song-list writer does today with a list laid out like each iPod's own.

Brief 270, package A. All six of Jake's iPods synced cleanly on
2026-12-09. The fixtures are made-up song lists and Play Counts files with
the layout those iPods' own files had (the same records, header sizes and
counts; every name, id, date and number invented), made by
tools/ipod-fixtures/make_fixture.py and checked against the real files,
privately, by tools/ipod-fixtures/verify_fixture.py.

For each iPod this pins:
  * that the fixture is the file it was (sha256),
  * what the reader sees in it (songs, playlists, header version),
  * that the Play Counts file lists exactly that many rows, in the
    row size that iPod's own software used,
  * that the list is unsigned, as every list the app has written is,
  * and the exact bytes the writer produces when it rewrites that list
    with a fixed clock and fixed random numbers.

The last one is the regression net. A change to the writer that moves
one byte of any iPod's list fails here, so it is seen and decided on
purpose. The rows handed to the writer are the reader's own, not the
library rows a sync hands it: a rewrite here resets each play count the
way the reader reports it (0). New songs, covers and converted files
are not exercised by this test. It says nothing about what an iPod does with the bytes: this
is a Mac-side test.

To accept a deliberate change:
    python3 core/tests/test_device_baselines.py --update
and review the expected.json diff with the change.

To refresh the fixtures from this Mac's own records (not needed for a
writer change): tools/ipod-fixtures/README.md.
"""
from __future__ import annotations

import contextlib
import gzip
import hashlib
import io
import json
import os
import random
import struct
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import db_reader  # noqa: E402

FIXTURES = Path(__file__).resolve().parent / 'fixtures' / 'devices'
DEVICES = ['original', 'punkpod', 'y2kpod', 'indiesleaze', 'ibandcamp', 'gen1']
FIXED_CLOCK = 1765324800.0  # 2025-12-10T00:00:00Z
FIXED_SEED = 270


def sha256(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def read_play_counts(b: bytes) -> dict:
    if b[:4] != b'mhdp':
        raise ValueError('not a Play Counts file')
    header_len, entry_len, entries = struct.unpack_from('<III', b, 4)
    return {'entryLength': entry_len, 'entries': entries,
            'sizeIsExact': len(b) == header_len + entry_len * entries}


def song_key(t: dict) -> tuple:
    # Only what the reader really reads from the file. It does not read play counts, ratings
    # or sizes (it answers 0), so those are held by the rewrite's sha256 alone.
    return (t.get('title'), t.get('artist'), t.get('album'), t.get('albumArtist'), t.get('genre'), t.get('path'),
            t.get('duration'), t.get('year'), t.get('trackNumber'), t.get('discNumber'))


def observe(name: str) -> dict:
    """Everything this test pins for one iPod, worked out from scratch."""
    folder = FIXTURES / name
    db = gzip.decompress((folder / 'iTunesDB.gz').read_bytes())
    plays = gzip.decompress((folder / 'PlayCounts.gz').read_bytes())
    with tempfile.TemporaryDirectory() as tmp:
        src = os.path.join(tmp, 'iTunesDB')
        out = os.path.join(tmp, 'out', 'iTunesDB')
        os.makedirs(os.path.dirname(out))
        with open(src, 'wb') as f:
            f.write(db)
        quiet = io.StringIO()
        with contextlib.redirect_stderr(quiet), contextlib.redirect_stdout(quiet):
            tracks = db_reader.parse_tracks(src)
            playlists = db_reader.parse_playlists(src, tracks)
            # Taken now: the writer changes the rows it is handed.
            songs_before = [song_key(t) for t in tracks]
            lists_before = [(p.get('name'), list(p.get('trackIds') or [])) for p in playlists]
            real_time, state, real_home = time.time, random.getstate(), os.environ.get('HOME')
            time.time = lambda: FIXED_CLOCK
            os.environ['HOME'] = tmp  # the writer reads a switch file under ~/.config
            random.seed(FIXED_SEED)
            try:
                # ipod_root is an empty folder: no file is found, so each
                # song keeps the size the list already records.
                db_reader.write_itunesdb(tracks, playlists, src, out, ipod_root=os.path.join(tmp, 'no-ipod'))
            finally:
                time.time = real_time
                if real_home is None:
                    os.environ.pop('HOME', None)
                else:
                    os.environ['HOME'] = real_home
                random.setstate(state)
            written = open(out, 'rb').read()
            again = db_reader.parse_tracks(out)
            again_lists = db_reader.parse_playlists(out, again)
    header_len = struct.unpack_from('<I', db, 4)[0]
    return {
        'fixtureSha256': sha256(db),
        'fixtureBytes': len(db),
        'headerLength': header_len,
        'headerVersion': struct.unpack_from('<I', db, 0x10)[0],
        'songHeaderLengths': sorted({struct.unpack_from('<I', db, p + 4)[0] for p in _offsets(db, b'mhit')}),
        'songs': len(tracks),
        'playlists': len(playlists),
        # libgpod puts hash58 at 0x58 (20 bytes) in a header of 0xF4 or more.
        'signed': header_len >= 0x6C and any(db[0x58:0x6C]),
        'playCounts': read_play_counts(plays),
        'rewrite': {
            'sha256': sha256(written),
            'bytes': len(written),
            'songs': len(again),
            'playlists': len(again_lists),
            'sameSongs': [song_key(t) for t in again] == songs_before,
            'samePlaylists': [(p.get('name'), list(p.get('trackIds') or [])) for p in again_lists] == lists_before,
            'headerUnchanged': written[:header_len][:8] + written[12:header_len] == db[:8] + db[12:header_len],
        },
    }


def _offsets(data: bytes, magic: bytes):
    pos = 0
    while pos + 12 <= len(data):
        m = data[pos:pos + 4]
        hlen, total = struct.unpack_from('<II', data, pos + 4)
        if m == magic:
            yield pos
        pos += total if m == b'mhod' else hlen


def main(argv: list[str]) -> int:
    update = '--update' in argv
    failed = 0
    for name in DEVICES:
        path = FIXTURES / name / 'expected.json'
        got = observe(name)
        if update:
            path.write_text(json.dumps(got, indent=2) + '\n')
            print(f'{name}: written')
            continue
        want = json.loads(path.read_text())
        problems = _diff(want, got)
        # Rules that hold whatever expected.json says.
        if got['playCounts']['entries'] != got['songs']:
            problems.append(f"the iPod listed {got['playCounts']['entries']} rows, the reader sees {got['songs']}")
        if not got['playCounts']['sizeIsExact']:
            problems.append('Play Counts file is not header + entries')
        if not (got['rewrite']['sameSongs'] and got['rewrite']['samePlaylists']):
            problems.append('rewriting the list changed a song or a playlist')
        if problems:
            failed += 1
            print(f'not ok - {name}')
            for p in problems:
                print(f'    {p}')
        else:
            print(f"ok - {name}: {got['songs']} songs, {got['playlists']} playlists, rewrite {got['rewrite']['sha256'][:12]}")
    if failed:
        print(f'\n{failed} of {len(DEVICES)} iPod baselines moved. If that was meant: --update, and review the diff.')
    return 1 if failed else 0


def _diff(want, got, at='') -> list[str]:
    if isinstance(want, dict) and isinstance(got, dict):
        out = []
        for k in sorted(set(want) | set(got)):
            out += _diff(want.get(k), got.get(k), f'{at}.{k}' if at else k)
        return out
    return [] if want == got else [f'{at}: was {want!r}, now {got!r}']


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
