#!/usr/bin/env python3
"""
Album covers on an iPod Classic (core/ipod_artwork.py SPARSE_FAMILIES,
db_reader.write_itunesdb build_track_data, 2026-12-10).

1. The table: the Classic's four formats in libgpod's order, sparse, never
   offered as an answer to "Which iPod is this?".
2. grow_mhit_header: only zeros are added, only the two lengths change.
3. Through the real writer, a Classic: four thumbnail files, ONE image for two
   songs that share a cover, every song's record 0x184 long with its link;
   the songs themselves are the bytes a sync without covers writes.
4. The next sync (the first one's song list as the template): links stay right,
   a new song with no cover does not inherit another song's cover, and a
   Classic whose covers all fail shows none rather than wrong ones.
5. An iPod Video and a mini are written exactly as before.
6. A thumbnail file is closed where libgpod closes it.
7. The song list is signed after the links are in it: the signature covers them.

Builds everything in a temp folder. Never reads or writes an iPod. Every name
and number here is made up. Needs Pillow (parts 3, 4, 5 and 7).

Run:  python3 core/tests/test_ipod_artwork_classic.py
"""
import os
import struct
import sys
import tempfile

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
import ipod_artwork as A  # noqa: E402
import ipod_hash58 as H  # noqa: E402
import db_reader  # noqa: E402

FAILURES = []
GUID = '0123456789ABCDEF'  # made up
SYSINFO_VIDEO = 'BoardHwName: iPod M25\nModelNumStr: MA002\n'
SYSINFO_MINI = 'BoardHwName: iPod Q22B\nModelNumStr: M9803\niPodFamily: 3\n'
CLASSIC_FORMATS = [(1061, 56, 56), (1055, 128, 128), (1068, 128, 128), (1060, 320, 320)]
CLASSIC_FILES = ['ArtworkDB', 'F1055_1.ithmb', 'F1060_1.ithmb', 'F1061_1.ithmb', 'F1068_1.ithmb']


def check(label, cond, detail=''):
    print(f"  {'ok  ' if cond else 'FAIL'} {label}{'' if cond else '  ' + str(detail)}")
    if not cond:
        FAILURES.append(label)


def have_pil():
    try:
        import PIL  # noqa: F401
        return True
    except ImportError:
        return False


def part_table():
    print('\n1. the table')
    c = A.MODELS.get('classic', {})
    check('the Classic is a family that gets covers', 'classic' in A.COVER_FORMATS)
    check('its formats are 1061 56x56, 1055 128x128, 1068 128x128, 1060 320x320 (itdb_device.c:562-568)',
          [(f['formatId'], f['width'], f['height']) for f in A.COVER_FORMATS.get('classic', ())] == CLASSIC_FORMATS)
    check('it is the only sparse-artwork family', A.SPARSE_FAMILIES == frozenset({'classic'}), A.SPARSE_FAMILIES)
    check('it is not offered in "Which iPod is this?"', c.get('pickable') is False)
    check('every other family stays pickable (no key)', all('pickable' not in e for k, e in A.MODELS.items() if k != 'classic'))
    check('a Classic model number names it', A.detect_ipod(ipod_root('ModelNumStr: xC293\n'))['family'] == 'classic')
    check('a Classic with an empty SysInfo is named by the remembered answer',
          A.detect_ipod(ipod_root(''), {'k': 'classic'}, 'k')['artwork'])


def ipod_root(sysinfo):
    root = tempfile.mkdtemp(prefix='jt-classic-art-')
    os.makedirs(os.path.join(root, 'iPod_Control', 'Device'))
    with open(os.path.join(root, 'iPod_Control', 'Device', 'SysInfo'), 'w') as f:
        f.write(sysinfo)
    os.makedirs(os.path.join(root, 'iPod_Control', 'Music', 'F00'))
    for n in 'abcd':
        with open(os.path.join(root, 'iPod_Control', 'Music', 'F00', n + '.m4a'), 'wb') as f:
            f.write(b'\0' * 1000)
    return root


def fake_mhit(hlen, mhods=b'mhod' + bytes(20)):
    hdr = bytearray(hlen)
    struct.pack_into('<4sII', hdr, 0, b'mhit', hlen, hlen + len(mhods))
    for i in range(16, hlen):
        hdr[i] = (i * 7) & 0xFF or 1
    return bytes(hdr) + mhods


def part_grow():
    print('\n2. grow_mhit_header')
    rec = fake_mhit(0xD4)
    g = A.grow_mhit_header(rec)
    hlen, total = struct.unpack_from('<II', g, 4)
    check('0xD4 becomes 0x184', hlen == 0x184 and total == len(g) == len(rec) + 0xB0, (hex(hlen), total))
    check('the old header bytes are where they were', g[12:0xD4] == rec[12:0xD4] and g[:4] == b'mhit')
    check('only zeros were added', g[0xD4:0x184] == bytes(0xB0))
    check('the mhods follow, unchanged', g[0x184:] == rec[0xD4:])
    check('growing twice changes nothing', A.grow_mhit_header(g) == g)
    long = fake_mhit(0x248)
    check('a header already past the link is left alone', A.grow_mhit_header(long) == long)
    check('not an mhit: returned as it came', A.grow_mhit_header(b'mhod' + bytes(40)) == b'mhod' + bytes(40))
    cut = rec[:-3]
    check('a record whose length disagrees with itself: returned as it came', A.grow_mhit_header(cut) == cut)
    p = A.patch_mhit_artwork(rec, 0x66, 4321, sparse=True)
    check('sparse patch: link is the image id', A.mhii_link_of(p) == 0x66 and p[A.MHIT_HAS_ARTWORK] == 1
          and struct.unpack_from('<I', p, A.MHIT_ARTWORK_SIZE)[0] == 4321)
    n = A.patch_mhit_artwork(rec, 0, 0, sparse=True)
    check('sparse patch, no cover: link 0, has_artwork 2', A.mhii_link_of(n) == 0 and n[A.MHIT_HAS_ARTWORK] == 2)
    v = A.patch_mhit_artwork(rec, 0x66, 4321)
    check('the Video patch does not change the record length', len(v) == len(rec) and A.mhii_link_of(v) is None)
    lv = A.patch_mhit_artwork(long, 0x66, 4321)
    check('the Video patch on a long header still writes link 0', A.mhii_link_of(lv) == 0)
    check('clear_inherited_link: a short record comes back as it came', A.clear_inherited_link(rec) == rec)
    c = A.clear_inherited_link(long)
    check('clear_inherited_link: a long record loses only its link',
          A.mhii_link_of(c) == 0 and c[:A.MHIT_MHII_LINK] == long[:A.MHIT_MHII_LINK] and c[A.MHIT_MHII_LINK + 4:] == long[A.MHIT_MHII_LINK + 4:])


def template(mhbd_len=244):
    mhlt = bytearray(92)
    struct.pack_into('<4sII', mhlt, 0, b'mhlt', 92, 0)
    mhsd = bytearray(96)
    struct.pack_into('<4sIII', mhsd, 0, b'mhsd', 96, 96 + len(mhlt), 1)
    mhbd = bytearray(mhbd_len)
    struct.pack_into('<4sII', mhbd, 0, b'mhbd', mhbd_len, mhbd_len + 96 + len(mhlt))
    struct.pack_into('<I', mhbd, 20, 1)
    return bytes(mhbd + mhsd + mhlt)


def rows(art_dir, n=3):
    def t(i, title, album, art):
        return {'id': i, 'title': title, 'artist': 'Made Up Band', 'album': album, 'genre': 'Rock',
                'path': ':iPod_Control:Music:F00:%s.m4a' % 'abcd'[i - 1], 'duration': 200000,
                'codec': 'alac', 'fileSize': 1000, 'audioFingerprint': 'fp%d' % i,
                'artworkPath': os.path.join(art_dir, art) if art else None}
    all_rows = [t(1, 'One', 'First', 'first.png'), t(2, 'Two', 'First', 'first.png'),
                t(3, 'Three', 'Second', 'second.png'), t(4, 'Four', 'Third', None)]
    return all_rows[:n]


def records(path):
    """Every mhit of a song list as (header, mhods), plus the file's bytes."""
    with open(path, 'rb') as f:
        data = f.read()
    out, pos = [], data.find(b'mhit')
    while pos != -1:
        hl, tot = struct.unpack_from('<II', data, pos + 4)
        out.append((data[pos:pos + hl], data[pos + hl:pos + tot]))
        pos = data.find(b'mhit', pos + tot)
    return data, out


def whole(data):
    """The song list's own lengths add up: every section, and the track list."""
    hl, total, = struct.unpack_from('<II', data, 4)
    if total != len(data):
        return 'mhbd total %d != %d' % (total, len(data))
    pos, n = hl, struct.unpack_from('<I', data, 20)[0]
    for _ in range(n):
        if data[pos:pos + 4] != b'mhsd':
            return 'no mhsd at %d' % pos
        shl, stot, kind = struct.unpack_from('<III', data, pos + 4)
        if kind == 1:
            lp = pos + shl
            lhl, cnt = struct.unpack_from('<II', data, lp + 4)
            p = lp + lhl
            for _ in range(cnt):
                if data[p:p + 4] != b'mhit':
                    return 'no mhit at %d' % p
                p += struct.unpack_from('<I', data, p + 8)[0]
            if p != pos + stot:
                return 'track list ends at %d, its section at %d' % (p, pos + stot)
        pos += stot
    return None if pos == len(data) else 'sections end at %d of %d' % (pos, len(data))


def after_tracks(data):
    """The playlists and the album list, without what two runs never share:
    each playlist's own id (a fresh random number on a new list, mhyp +0x18)
    and the time each playlist entry was written (mhip +0x1C)."""
    b = bytearray(data[data.find(b'mhsd', data.rfind(b'mhit')):])
    for tag, off, n in ((b'mhyp', 0x18, 8), (b'mhip', 0x1C, 4)):
        pos = b.find(tag)
        while pos != -1:
            b[pos + off:pos + off + n] = bytes(n)
            pos = b.find(tag, pos + 4)
    return bytes(b)


def masked(h):
    """A header with the fields a second run stamps afresh, and the covers' own, zeroed."""
    b = bytearray(h[:0xD4])
    for off, n in ((4, 8), (0x20, 4), (0x58, 4), (0x68, 4), (A.MHIT_ARTWORK_COUNT, 2), (A.MHIT_ARTWORK_SIZE, 4),
                   (A.MHIT_HAS_ARTWORK, 1)):
        b[off:off + n] = bytes(n)
    return bytes(b)


def make_covers(d):
    from PIL import Image
    art = os.path.join(d, 'covers')
    os.makedirs(art)
    Image.new('RGB', (600, 600), (200, 30, 10)).save(os.path.join(art, 'first.png'))
    Image.new('RGB', (400, 200), (10, 30, 200)).save(os.path.join(art, 'second.png'))
    return art


def part_writer():
    print('\n3. a Classic, through db_reader.write_itunesdb')
    d = tempfile.mkdtemp(prefix='jt-classic-writer-')
    art = make_covers(d)
    tpl = os.path.join(d, 'template')
    with open(tpl, 'wb') as f:
        f.write(template())
    classic = ipod_root('')   # a Classic's SysInfo is often 0 bytes; the family comes from set-up
    out, art_out, plain = os.path.join(d, 'itdb'), os.path.join(d, 'art'), os.path.join(d, 'itdb-plain')
    report = {}
    db_reader.write_itunesdb(rows(art, 4), [], tpl, out, ipod_root=classic, artwork_out=art_out,
                             artwork_report=report, artwork_family='classic')
    db_reader.write_itunesdb(rows(art, 4), [], tpl, plain, ipod_root=classic)
    check('the report names the Classic', report.get('model') == 'classic' and report.get('sparse') is True, report)
    check('3 songs with a cover, 2 covers', report.get('images') == 3 and report.get('covers') == 2, report)
    names = sorted(os.listdir(art_out)) if os.path.isdir(art_out) else []
    check('ArtworkDB and the four thumbnail files', names == CLASSIC_FILES, names)
    with open(os.path.join(art_out, 'ArtworkDB'), 'rb') as f:
        p = A.parse_artworkdb(f.read())
    data, recs = records(out)
    pdata, precs = records(plain)
    check('the song list adds up', whole(data) is None, whole(data))
    check('four songs', len(recs) == 4)
    check('every record is 0x184 long', [len(h) for h, _ in recs] == [0x184] * 4, [hex(len(h)) for h, _ in recs])
    links = [A.mhii_link_of(h) for h, _ in recs]
    check('two songs of one album share image 0x64, the third has 0x65, the fourth none', links == [0x64, 0x64, 0x65, 0], links)
    check('two covers, two images', [im['id'] for im in p['images']] == [0x64, 0x65], p['images'])
    check('each image names the first song that wears it (mhit +0x70)',
          [im['song_id'] for im in p['images']] == [A.song_id_of(recs[0][0]), A.song_id_of(recs[2][0])])
    check('every image has the four formats in table order',
          all([t['format_id'] for t in im['thumbs']] == [f[0] for f in CLASSIC_FORMATS] for im in p['images']))
    check('the format list is the table reversed (g_list_prepend)',
          [f[0] for f in p['formats']] == [f[0] for f in reversed(CLASSIC_FORMATS)], p['formats'])
    sizes = {n: os.path.getsize(os.path.join(art_out, n)) for n in names if n != 'ArtworkDB'}
    check('each cover is drawn once per format', sizes == {'F1061_1.ithmb': 2 * 56 * 56 * 2, 'F1055_1.ithmb': 2 * 128 * 128 * 2,
                                                         'F1068_1.ithmb': 2 * 128 * 128 * 2, 'F1060_1.ithmb': 2 * 320 * 320 * 2}, sizes)
    check('has_artwork 1, 1, 1, 2', [h[A.MHIT_HAS_ARTWORK] for h, _ in recs] == [1, 1, 1, 2])
    check('artwork size is the cover file\'s', struct.unpack_from('<I', recs[0][0], A.MHIT_ARTWORK_SIZE)[0]
          == os.path.getsize(os.path.join(art, 'first.png')))
    check('the bytes added to each record are zeros but for the link',
          all(h[0xD4:A.MHIT_MHII_LINK] == bytes(A.MHIT_MHII_LINK - 0xD4) and h[A.MHIT_MHII_LINK + 4:] == bytes(0x184 - A.MHIT_MHII_LINK - 4)
              for h, _ in recs))
    check('without covers the same songs are 0xD4 records', [len(h) for h, _ in precs] == [0xD4] * 4)
    check('the songs are the songs a sync without covers writes (header)', [masked(h) for h, _ in recs] == [masked(h) for h, _ in precs])
    check('...and the same names, paths and kinds (mhods)', [m for _, m in recs] == [m for _, m in precs])
    check('everything after the track list is the same', after_tracks(data) == after_tracks(pdata))
    wide = [t for t in p['images'][1]['thumbs'] if t['format_id'] == 1060][0]
    check('a 2:1 cover is fit and padded in 320x320', (wide['hpad'], wide['vpad'], wide['width'], wide['height']) == (0, 80, 320, 240), wide)
    return d, art, out, classic


def part_next_sync(d, art, first_out, classic):
    print('\n4. the next sync, and covers that fail')
    out, art_out = os.path.join(d, 'itdb-2'), os.path.join(d, 'art-2')
    # Songs 2 and 3 only, then song 4 comes back as a NEW record built from song 2's.
    tr = [r for r in rows(art, 4) if r['id'] in (2, 3)]
    new = dict(rows(art, 4)[3], path=':iPod_Control:Music:F00:d.m4a', id=9, audioFingerprint='fp9')
    with open(os.path.join(classic, 'iPod_Control', 'Music', 'F00', 'd.m4a'), 'wb') as f:
        f.write(b'\0' * 1000)
    # Drop song 4's record from the template so it is new here.
    tdata, _ = records(first_out)
    tpl2 = os.path.join(d, 'template-2')
    with open(tpl2, 'wb') as f:
        f.write(tdata)
    db_reader.write_itunesdb(tr + [new], [], tpl2, out, ipod_root=classic, artwork_out=art_out, artwork_family='classic')
    data, recs = records(out)
    check('the song list adds up', whole(data) is None, whole(data))
    check('records already 0x184 long stay that long', [len(h) for h, _ in recs] == [0x184] * 3, [hex(len(h)) for h, _ in recs])
    links = [A.mhii_link_of(h) for h, _ in recs]
    check('ids are handed out afresh: 0x64, 0x65, and no cover is 0', links == [0x64, 0x65, 0], links)
    check('the song with no cover says so', recs[2][0][A.MHIT_HAS_ARTWORK] == 2)

    # A new song, no cover, on a template whose first record has a link.
    out3, art3 = os.path.join(d, 'itdb-3'), os.path.join(d, 'art-3')
    fresh = dict(rows(art, 4)[3], id=11, audioFingerprint='fp11')
    fresh['path'] = ':iPod_Control:Music:F00:zz-not-on-the-ipod.m4a'
    db_reader.write_itunesdb([rows(art, 4)[0], fresh], [], tpl2, out3, ipod_root=classic, artwork_out=art3, artwork_family='classic')
    _, r3 = records(out3)
    check('a new song does not inherit another song\'s cover', [A.mhii_link_of(h) for h, _ in r3] == [0x64, 0], [A.mhii_link_of(h) for h, _ in r3])

    # Every cover unreadable: no ArtworkDB is installed, and no record points at an old one.
    bad = os.path.join(d, 'broken.jpg')
    with open(bad, 'wb') as f:
        f.write(b'not an image')
    tr = rows(art, 3)
    for r in tr:
        r['artworkPath'] = bad
    out4, art4 = os.path.join(d, 'itdb-4'), os.path.join(d, 'art-4')
    db_reader.write_itunesdb(tr, [], tpl2, out4, ipod_root=classic, artwork_out=art4, artwork_family='classic')
    data4, r4 = records(out4)
    check('covers all failed: the song list is still written', len(r4) == 3 and whole(data4) is None)
    check('...nothing is left for the iPod to install', not os.path.isdir(art4) or os.listdir(art4) == [])
    check('...and every link is 0, so no song shows another\'s cover', [A.mhii_link_of(h) for h, _ in r4] == [0, 0, 0],
          [A.mhii_link_of(h) for h, _ in r4])
    check('...and says it has none', [h[A.MHIT_HAS_ARTWORK] for h, _ in r4] == [2, 2, 2])

    # The cover lookup itself failed, so the sync asked for no covers at all (no artwork_out):
    # songs already there keep their links (the iPod keeps its old ArtworkDB), a new song gets 0.
    out5 = os.path.join(d, 'itdb-5')
    db_reader.write_itunesdb([rows(art, 4)[0], rows(art, 4)[2], fresh], [], tpl2, out5, ipod_root=classic)
    _, r5 = records(out5)
    check('no covers asked for: old songs keep their links, a new song has none',
          [A.mhii_link_of(h) for h, _ in r5] == [0x64, 0x65, 0], [A.mhii_link_of(h) for h, _ in r5])


def part_others(d, art):
    print('\n5. an iPod Video and a mini are written as before')
    tpl = os.path.join(d, 'template')
    video = ipod_root(SYSINFO_VIDEO)
    out, art_out = os.path.join(d, 'itdb-video'), os.path.join(d, 'art-video')
    report = {}
    db_reader.write_itunesdb(rows(art, 3), [], tpl, out, ipod_root=video, artwork_out=art_out, artwork_report=report)
    _, recs = records(out)
    with open(os.path.join(art_out, 'ArtworkDB'), 'rb') as f:
        p = A.parse_artworkdb(f.read())
    check('Video: records stay 0xD4', [len(h) for h, _ in recs] == [0xD4] * 3)
    check('Video: one image per song with a cover', len(p['images']) == 3 and report.get('images') == 3 and report.get('sparse') is False, report)
    check('Video: its two files only', sorted(os.listdir(art_out)) == ['ArtworkDB', 'F1028_1.ithmb', 'F1029_1.ithmb'])
    mini = ipod_root(SYSINFO_MINI)
    out_m, out_p = os.path.join(d, 'itdb-mini'), os.path.join(d, 'itdb-mini-plain')
    db_reader.write_itunesdb(rows(art, 3), [], tpl, out_m, ipod_root=mini, artwork_out=os.path.join(d, 'art-mini'))
    db_reader.write_itunesdb(rows(art, 3), [], tpl, out_p, ipod_root=mini)
    _, m = records(out_m)
    _, pl = records(out_p)

    def stamped(h):
        b = bytearray(h)
        for off in (0x20, 0x58, 0x68):
            b[off:off + 4] = bytes(4)
        return bytes(b)
    check('mini: every record is the one a sync without covers writes',
          [(stamped(h), mh) for h, mh in m] == [(stamped(h), mh) for h, mh in pl])
    # A mini that someone answered "classic" for: its own SysInfo wins, nothing changes.
    out_w = os.path.join(d, 'itdb-mini-wrong')
    db_reader.write_itunesdb(rows(art, 3), [], tpl, out_w, ipod_root=mini, artwork_out=os.path.join(d, 'art-mini-wrong'),
                             artwork_family='classic')
    _, w = records(out_w)
    check('mini with a wrong "classic" answer: still a mini\'s records', [len(h) for h, _ in w] == [0xD4] * 3)


def part_rollover():
    print('\n6. where a thumbnail file ends')
    keep = A.ITHUMB_MAX_SIZE

    def run(limit, size, n):
        A.ITHUMB_MAX_SIZE = limit
        try:
            entries = [{'id': 0x64 + i, 'song_id': 1000 + i,
                        'cover': {'key': 'c%d' % i, 'size': 10,
                                  'thumbs': [{'format_id': 1060, 'data': bytes([i + 1]) * size, 'hpad': 0, 'vpad': 0, 'width': 1, 'height': 1}]}}
                       for i in range(n)]
            db, files = A.build_artwork_db(entries, [{'formatId': 1060, 'width': 1, 'height': 1, 'bytesPerPixel': size}])
            return A.parse_artworkdb(db), files
        finally:
            A.ITHUMB_MAX_SIZE = keep
    p, files = run(250, 100, 5)
    check('a thumbnail that would end past the limit opens the next file (ithumb-writer.c)',
          {k: len(v) for k, v in files.items()} == {'F1060_1.ithmb': 200, 'F1060_2.ithmb': 200, 'F1060_3.ithmb': 100}, {k: len(v) for k, v in files.items()})
    check('every image names its file and offset',
          [(im['thumbs'][0]['filename'], im['thumbs'][0]['offset']) for im in p['images']]
          == [(':F1060_1.ithmb', 0), (':F1060_1.ithmb', 100), (':F1060_2.ithmb', 0), (':F1060_2.ithmb', 100), (':F1060_3.ithmb', 0)])
    _, even = run(200, 100, 5)
    check('a size that divides the limit fills each file exactly (the Video\'s sizes: no change)',
          {k: len(v) for k, v in even.items()} == {'F1060_1.ithmb': 200, 'F1060_2.ithmb': 200, 'F1060_3.ithmb': 100})
    check('the real limit is libgpod\'s', keep == 256 * 1000 * 1000)
    for fam in ('video', 'nano-1g', 'nano-2g', 'photo'):
        for f in A.COVER_FORMATS[fam]:
            per_file = keep // A.format_bytes(f)
            check(f'{fam} {f["formatId"]}: more covers fit one file ({per_file:,}) than its iPod can hold songs', per_file >= 3000)


def part_signed(first_out):
    print('\n7. the signature covers the links')
    with open(first_out, 'rb') as f:
        db = f.read()
    signed = H.sign(db, GUID)
    check('the list with covers signs', H.is_signed_for(signed, GUID))
    pos = signed.find(b'mhit')
    check('its first record still carries its link', struct.unpack_from('<I', signed, pos + A.MHIT_MHII_LINK)[0] == 0x64)
    moved = bytearray(signed)
    struct.pack_into('<I', moved, pos + A.MHIT_MHII_LINK, 0x65)
    check('a link changed after signing is not this iPod\'s signature any more', not H.is_signed_for(bytes(moved), GUID))
    check('signing changes no record', signed[pos:] == db[pos:])


def main():
    part_table()
    part_grow()
    part_rollover()
    if not have_pil():
        print('\n3-5, 7. skip (Pillow not installed)')
    else:
        d, art, first_out, classic = part_writer()
        part_next_sync(d, art, first_out, classic)
        part_others(d, art)
        part_signed(first_out)
    print('\n' + ('all ok' if not FAILURES else f'{len(FAILURES)} FAILED: {FAILURES}'))
    return 1 if FAILURES else 0


if __name__ == '__main__':
    sys.exit(main())
