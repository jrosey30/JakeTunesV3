"""
The signed iTunesDB: what an iPod classic needs (2026-12-09).

Every other iPod JakeTunes syncs takes the layout core/db_reader.py writes. A
classic's firmware ignores a song list that is not signed: an HMAC-SHA1
("hash58") keyed by the iPod's own FireWire GUID, stored in the mhbd header.
An unsigned one shows no songs at all. It is also a newer layout: wider song
records, an artist list and an album list the songs point at, jump tables for
the menus, and sparse artwork (a song names its cover by id).

Byte layouts follow libgpod (gtkpod/libgpod master, src/): itdb_itunesdb.c
(mk_mhbd, mk_mhit, mk_mhod, write_playlist, mk_mhia, mk_mhii), itdb_hash58.c,
itdb_track.c (itdb_track_set_defaults). This is the layout that worked on a
real hash58 iPod (a nano 3G, ~/bin/guest_ipod_sync.py).

This module only turns prepared songs into bytes. It reads no library, no
iPod and no files; db_reader.write_itunesdb prepares the songs and writes.

ANY byte changed after signing breaks the signature. Nothing may edit the
file afterwards (src/main/ipod-catalog-order.ts must not run on it).
"""

from __future__ import annotations

import hashlib
import struct
import time

MAC_EPOCH = 2082844800
FIRST_TRACK_ID = 10000      # the same first id conformCatalogIdOrder hands every other iPod
HASH58 = 1                  # mhbd +0x30: ITDB_CHECKSUM_HASH58
ARTWORK_MIN_ID = 0x64       # db-artwork-writer.c ipod_artwork_db_set_ids

# mhod types (libgpod itdb_itunesdb.c)
M_TITLE, M_PATH, M_ALBUM, M_ARTIST, M_GENRE, M_FILETYPE = 1, 2, 3, 4, 5, 6
M_ALBUMARTIST, M_SORT_ARTIST, M_SORT_TITLE, M_SORT_ALBUM = 22, 23, 27, 28
M_SORT_TABLE, M_JUMP_TABLE, M_PLAYLIST = 52, 53, 100
M_ALBUM_ALBUM, M_ALBUM_ARTIST = 200, 201
M_ARTIST_NAME = 300

# The master playlist's menu tables: title, artist, album, genre, composer.
SORT_TITLE, SORT_ARTIST, SORT_ALBUM, SORT_GENRE, SORT_COMPOSER = 3, 5, 4, 7, 0x12
SORT_ORDER = (SORT_TITLE, SORT_ARTIST, SORT_ALBUM, SORT_GENRE, SORT_COMPOSER)

# Per file type: the u32 at mhit 0x18, its two type bytes, and the two fields
# itdb_track_set_defaults sets from the type (unk126, unk144).
FILE_TYPES = {
    b'MP3 ': (0x4D503320, 1, 1, 0xFFFF, 0x000C),
    b'M4A ': (0x4D344120, 0, 0, 0xFFFF, 0x0033),
    b'WAV ': (0x57415620, 0, 0, 0x0000, 0x0000),
    b'AIFF': (0x41494646, 0, 0, 0x0000, 0x0000),
}


class BadGuid(ValueError):
    """Not a usable FireWire GUID, so nothing can be signed."""


def parse_guid(text):
    """16 hex digits (the iPod's USB serial number in normal mode) -> 8 bytes."""
    s = str(text or '').strip()
    if s[:2].lower() == '0x':
        s = s[2:]
    if len(s) != 16 or any(c not in '0123456789abcdefABCDEF' for c in s):
        raise BadGuid('not a 16-digit iPod id')
    raw = bytes.fromhex(s)
    if raw == bytes(8):
        raise BadGuid('not a 16-digit iPod id')
    return raw


# --------------------------------------------------------------------------
# hash58 (libgpod itdb_hash58.c)
# --------------------------------------------------------------------------

TABLE1 = bytes([
    0x63, 0x7C, 0x77, 0x7B, 0xF2, 0x6B, 0x6F, 0xC5, 0x30, 0x01, 0x67, 0x2B, 0xFE, 0xD7, 0xAB, 0x76,
    0xCA, 0x82, 0xC9, 0x7D, 0xFA, 0x59, 0x47, 0xF0, 0xAD, 0xD4, 0xA2, 0xAF, 0x9C, 0xA4, 0x72, 0xC0,
    0xB7, 0xFD, 0x93, 0x26, 0x36, 0x3F, 0xF7, 0xCC, 0x34, 0xA5, 0xE5, 0xF1, 0x71, 0xD8, 0x31, 0x15,
    0x04, 0xC7, 0x23, 0xC3, 0x18, 0x96, 0x05, 0x9A, 0x07, 0x12, 0x80, 0xE2, 0xEB, 0x27, 0xB2, 0x75,
    0x09, 0x83, 0x2C, 0x1A, 0x1B, 0x6E, 0x5A, 0xA0, 0x52, 0x3B, 0xD6, 0xB3, 0x29, 0xE3, 0x2F, 0x84,
    0x53, 0xD1, 0x00, 0xED, 0x20, 0xFC, 0xB1, 0x5B, 0x6A, 0xCB, 0xBE, 0x39, 0x4A, 0x4C, 0x58, 0xCF,
    0xD0, 0xEF, 0xAA, 0xFB, 0x43, 0x4D, 0x33, 0x85, 0x45, 0xF9, 0x02, 0x7F, 0x50, 0x3C, 0x9F, 0xA8,
    0x51, 0xA3, 0x40, 0x8F, 0x92, 0x9D, 0x38, 0xF5, 0xBC, 0xB6, 0xDA, 0x21, 0x10, 0xFF, 0xF3, 0xD2,
    0xCD, 0x0C, 0x13, 0xEC, 0x5F, 0x97, 0x44, 0x17, 0xC4, 0xA7, 0x7E, 0x3D, 0x64, 0x5D, 0x19, 0x73,
    0x60, 0x81, 0x4F, 0xDC, 0x22, 0x2A, 0x90, 0x88, 0x46, 0xEE, 0xB8, 0x14, 0xDE, 0x5E, 0x0B, 0xDB,
    0xE0, 0x32, 0x3A, 0x0A, 0x49, 0x06, 0x24, 0x5C, 0xC2, 0xD3, 0xAC, 0x62, 0x91, 0x95, 0xE4, 0x79,
    0xE7, 0xC8, 0x37, 0x6D, 0x8D, 0xD5, 0x4E, 0xA9, 0x6C, 0x56, 0xF4, 0xEA, 0x65, 0x7A, 0xAE, 0x08,
    0xBA, 0x78, 0x25, 0x2E, 0x1C, 0xA6, 0xB4, 0xC6, 0xE8, 0xDD, 0x74, 0x1F, 0x4B, 0xBD, 0x8B, 0x8A,
    0x70, 0x3E, 0xB5, 0x66, 0x48, 0x03, 0xF6, 0x0E, 0x61, 0x35, 0x57, 0xB9, 0x86, 0xC1, 0x1D, 0x9E,
    0xE1, 0xF8, 0x98, 0x11, 0x69, 0xD9, 0x8E, 0x94, 0x9B, 0x1E, 0x87, 0xE9, 0xCE, 0x55, 0x28, 0xDF,
    0x8C, 0xA1, 0x89, 0x0D, 0xBF, 0xE6, 0x42, 0x68, 0x41, 0x99, 0x2D, 0x0F, 0xB0, 0x54, 0xBB, 0x16,
])

TABLE2 = bytes([
    0x52, 0x09, 0x6A, 0xD5, 0x30, 0x36, 0xA5, 0x38, 0xBF, 0x40, 0xA3, 0x9E, 0x81, 0xF3, 0xD7, 0xFB,
    0x7C, 0xE3, 0x39, 0x82, 0x9B, 0x2F, 0xFF, 0x87, 0x34, 0x8E, 0x43, 0x44, 0xC4, 0xDE, 0xE9, 0xCB,
    0x54, 0x7B, 0x94, 0x32, 0xA6, 0xC2, 0x23, 0x3D, 0xEE, 0x4C, 0x95, 0x0B, 0x42, 0xFA, 0xC3, 0x4E,
    0x08, 0x2E, 0xA1, 0x66, 0x28, 0xD9, 0x24, 0xB2, 0x76, 0x5B, 0xA2, 0x49, 0x6D, 0x8B, 0xD1, 0x25,
    0x72, 0xF8, 0xF6, 0x64, 0x86, 0x68, 0x98, 0x16, 0xD4, 0xA4, 0x5C, 0xCC, 0x5D, 0x65, 0xB6, 0x92,
    0x6C, 0x70, 0x48, 0x50, 0xFD, 0xED, 0xB9, 0xDA, 0x5E, 0x15, 0x46, 0x57, 0xA7, 0x8D, 0x9D, 0x84,
    0x90, 0xD8, 0xAB, 0x00, 0x8C, 0xBC, 0xD3, 0x0A, 0xF7, 0xE4, 0x58, 0x05, 0xB8, 0xB3, 0x45, 0x06,
    0xD0, 0x2C, 0x1E, 0x8F, 0xCA, 0x3F, 0x0F, 0x02, 0xC1, 0xAF, 0xBD, 0x03, 0x01, 0x13, 0x8A, 0x6B,
    0x3A, 0x91, 0x11, 0x41, 0x4F, 0x67, 0xDC, 0xEA, 0x97, 0xF2, 0xCF, 0xCE, 0xF0, 0xB4, 0xE6, 0x73,
    0x96, 0xAC, 0x74, 0x22, 0xE7, 0xAD, 0x35, 0x85, 0xE2, 0xF9, 0x37, 0xE8, 0x1C, 0x75, 0xDF, 0x6E,
    0x47, 0xF1, 0x1A, 0x71, 0x1D, 0x29, 0xC5, 0x89, 0x6F, 0xB7, 0x62, 0x0E, 0xAA, 0x18, 0xBE, 0x1B,
    0xFC, 0x56, 0x3E, 0x4B, 0xC6, 0xD2, 0x79, 0x20, 0x9A, 0xDB, 0xC0, 0xFE, 0x78, 0xCD, 0x5A, 0xF4,
    0x1F, 0xDD, 0xA8, 0x33, 0x88, 0x07, 0xC7, 0x31, 0xB1, 0x12, 0x10, 0x59, 0x27, 0x80, 0xEC, 0x5F,
    0x60, 0x51, 0x7F, 0xA9, 0x19, 0xB5, 0x4A, 0x0D, 0x2D, 0xE5, 0x7A, 0x9F, 0x93, 0xC9, 0x9C, 0xEF,
    0xA0, 0xE0, 0x3B, 0x4D, 0xAE, 0x2A, 0xF5, 0xB0, 0xC8, 0xEB, 0xBB, 0x3C, 0x83, 0x53, 0x99, 0x61,
    0x17, 0x2B, 0x04, 0x7E, 0xBA, 0x77, 0xD6, 0x26, 0xE1, 0x69, 0x14, 0x63, 0x55, 0x21, 0x0C, 0x7D,
])

FIXED = bytes([0x67, 0x23, 0xFE, 0x30, 0x45, 0x33, 0xF8, 0x90, 0x99,
               0x21, 0x07, 0xC1, 0xD0, 0x12, 0xB2, 0xA1, 0x07, 0x81])


def _lcm_c(a, b):
    """lcm() of itdb_hash58.c, its gcd loop included."""
    if a == 0 or b == 0:
        return 1
    x, y = a, b
    while True:
        x = x % y
        if x == 0:
            g = y
            break
        y = y % x
        if y == 0:
            g = x
            break
    return (a * b) // g


def hash58_key(guid):
    y = bytearray(16)
    for i in range(4):
        cur = _lcm_c(guid[i * 2], guid[i * 2 + 1])
        hi, lo = (cur >> 8) & 0xFF, cur & 0xFF
        y[i * 4:i * 4 + 4] = bytes([TABLE1[hi], TABLE2[hi], TABLE1[lo], TABLE2[lo]])
    return hashlib.sha1(FIXED + bytes(y)).digest() + bytes(44)


def hash58_of(db, guid):
    """The signature a song list must carry on this iPod. The fields the
    firmware doesn't hash are zeroed first, whatever the file holds there."""
    b = bytearray(db)
    b[0x18:0x20] = bytes(8)
    b[0x32:0x46] = bytes(20)
    b[0x58:0x6C] = bytes(20)
    key = hash58_key(guid)
    inner = hashlib.sha1(bytes(k ^ 0x36 for k in key) + bytes(b)).digest()
    return hashlib.sha1(bytes(k ^ 0x5C for k in key) + inner).digest()


def sign(db, guid):
    """Stamp the scheme and the signature into a whole iTunesDB (bytearray)."""
    if bytes(db[:4]) != b'mhbd' or len(db) < 0x6C:
        raise ValueError('not an iTunesDB')
    struct.pack_into('<H', db, 0x30, HASH58)
    db[0x58:0x6C] = hash58_of(db, guid)


# --------------------------------------------------------------------------
# records
# --------------------------------------------------------------------------

def u16(v): return struct.pack('<H', v & 0xFFFF)
def u32(v): return struct.pack('<I', v & 0xFFFFFFFF)
def u64(v): return struct.pack('<Q', v & 0xFFFFFFFFFFFFFFFF)


def stable_id(guid, *parts):
    """A nonzero 64-bit id that is the same on every sync of this iPod."""
    h = hashlib.sha1(guid + '\x00'.join(str(p) for p in parts).encode('utf-8', 'surrogatepass')).digest()
    return int.from_bytes(h[:8], 'little') | 0x8000000000000000


def mac_time(t):
    """Unix seconds -> the iPod's clock (local time; the iPod has no zones)."""
    if not t:
        return 0
    lt = time.localtime(t)
    return int(t) + MAC_EPOCH + (lt.tm_gmtoff or 0)


def mhod_string(mtype, s):
    enc = s.encode('utf-16-le', 'surrogatepass')
    return (b'mhod' + u32(24) + u32(len(enc) + 40) + u32(mtype) + bytes(8)
            + u32(1) + u32(len(enc)) + u32(1) + u32(0) + enc)


def mhod_position(pos):
    return b'mhod' + u32(24) + u32(44) + u32(M_PLAYLIST) + bytes(8) + u32(pos) + bytes(16)


def mhod_playlist_prefs():
    """mk_long_mhod_id_playlist, as libgpod writes it."""
    b = b'mhod' + u32(0x18) + u32(0x0288) + u32(M_PLAYLIST) + bytes(24)
    b += u32(0x010084) + u32(0x05) + u32(0x09) + u32(0x03) + u32(0x120001) + bytes(12)
    b += u32(0xc80002) + bytes(12) + u32(0x3c000d) + bytes(12) + u32(0x7d0004) + bytes(12)
    b += u32(0x7d0003) + bytes(12) + u32(0x640008) + bytes(12)
    b += u32(0x640017) + u32(0x01) + bytes(8)
    b += u32(0x500014) + u32(0x01) + bytes(8)
    b += u32(0x7d0015) + u32(0x01) + bytes(114 * 4)
    assert len(b) == 0x288
    return b


def mk_mhit(s, now):
    """One song. `s` is a prepared song (see build)."""
    marker, t1, t2, unk126, unk144 = FILE_TYPES[s['marker']]
    h = bytearray(0x248)

    def p32(off, v):
        struct.pack_into('<I', h, off, int(v) & 0xFFFFFFFF)

    def p16(off, v):
        struct.pack_into('<H', h, off, int(v) & 0xFFFF)

    def p64(off, v):
        struct.pack_into('<Q', h, off, int(v) & 0xFFFFFFFFFFFFFFFF)

    h[0:4] = b'mhit'
    p32(0x04, 0x248)
    p32(0x10, s['id'])
    p32(0x14, 1)                       # visible
    p32(0x18, marker)
    h[0x1C], h[0x1D] = t1, t2
    p32(0x20, now)                     # time modified
    p32(0x24, s['size'])
    p32(0x28, s['length_ms'])
    p32(0x2C, s['track'])
    p32(0x30, s['tracks'])
    p32(0x34, s['year'])
    p32(0x38, s['bitrate'])
    p32(0x3C, s['sample_rate'] << 16)
    p32(0x50, s['play_count'])
    p32(0x58, s['played'])
    p32(0x5C, s['disc'])
    p32(0x60, s['discs'])
    p32(0x68, s['added'] or now)
    p64(0x70, s['dbid'])
    image = s.get('image_id', 0)
    p16(0x7C, 1 if image else 0)       # artwork count
    p16(0x7E, unk126)
    p32(0x80, s.get('image_size', 0) if image else 0)
    struct.pack_into('<f', h, 0x88, float(s['sample_rate']))
    p16(0x90, unk144)
    h[0xA4] = 1 if image else 2        # has artwork: 1 yes, 2 no
    p64(0xA8, s['dbid'])
    h[0xB2] = 1                        # mark unplayed
    p32(0xD0, 1)                       # media type: audio
    p32(0x120, s['album_id'])
    p64(0x124, 0)                      # = mhbd +0x24
    p32(0x12C, s['size'])
    p64(0x134, 0x808080808080)
    p32(0x160, image)                  # sparse artwork: the cover's id
    p32(0x168, 1)
    p32(0x1E0, s['artist_id'])
    kids = [mhod_string(t, v) for t, v in (
        (M_TITLE, s['title']), (M_ARTIST, s['artist']), (M_ALBUM, s['album']),
        (M_FILETYPE, s['filetype']), (M_PATH, s['path']), (M_GENRE, s['genre']),
        (M_ALBUMARTIST, s['album_artist']), (M_SORT_ARTIST, s['sort_artist']),
        (M_SORT_TITLE, s['sort_title']), (M_SORT_ALBUM, s['sort_album'])) if v]
    body = b''.join(kids)
    p32(0x08, len(h) + len(body))
    p32(0x0C, len(kids))
    return bytes(h) + body


def mk_mhsd(kind, payload):
    return b'mhsd' + u32(96) + u32(96 + len(payload)) + u32(kind) + bytes(80) + payload


def mk_list(magic, n):
    return magic + u32(92) + u32(n) + bytes(80)


def _jump_letter(text):
    """The letter the fast-scroll shows for a sort key: the first letter or
    digit, '0' for a digit (mhod53 in libgpod)."""
    for ch in text or '':
        if ch.isalpha():
            up = ord(ch.upper()[0])
            return up if up < 0x10000 else ord('0')
        if ch.isalnum():
            return ord('0')
    return ord('0')


def mk_sort_tables(n, orders):
    """The menu tables. orders: {sort type: ([song index...], [sort text...])},
    the indices in menu order and the text each was sorted by."""
    out = []
    for kind in SORT_ORDER:
        order, text = orders[kind]
        if sorted(order) != list(range(n)):
            raise ValueError('sort table %d does not hold every song once' % kind)
        out.append(b'mhod' + u32(24) + u32(4 * n + 72) + u32(M_SORT_TABLE) + bytes(8)
                   + u32(kind) + u32(n) + bytes(40) + struct.pack('<%dI' % n, *order))
        jumps, last = [], None
        for pos, idx in enumerate(order):
            letter = _jump_letter(text[idx])
            if letter != last:
                jumps.append([letter, pos, 0])
                last = letter
            jumps[-1][2] += 1
        out.append(b'mhod' + u32(24) + u32(12 * len(jumps) + 40) + u32(M_JUMP_TABLE) + bytes(8)
                   + u32(kind) + u32(len(jumps)) + bytes(8)
                   + b''.join(u16(a) + u16(0) + u32(b) + u32(c) for a, b, c in jumps))
    return out


def mk_playlist(name, ids, pl_id, now, master=False, tables=()):
    kids = [mhod_string(M_TITLE, name), mhod_playlist_prefs()] + list(tables)
    items = b''.join(
        b'mhip' + u32(76) + u32(76 + 44) + u32(1) + u32(0) + u32(0) + u32(i) + u32(0) + u32(0)
        + bytes(40) + mhod_position(pos) for pos, i in enumerate(ids))
    body = b''.join(kids) + items
    hdr = (b'mhyp' + u32(108) + u32(108 + len(body)) + u32(len(kids)) + u32(len(ids))
           + bytes([1 if master else 0, 0, 0, 0]) + u32(now) + u64(pl_id) + u32(0)
           + u16(1) + u16(0) + u32(1) + bytes(60))
    assert len(hdr) == 108
    return hdr + body


def mk_mhia(al):
    kids = [mhod_string(M_ALBUM_ALBUM, al['album'])]
    if al['artist']:
        kids.append(mhod_string(M_ALBUM_ARTIST, al['artist']))
    body = b''.join(kids)
    return (b'mhia' + u32(88) + u32(88 + len(body)) + u32(len(kids)) + u32(al['id'])
            + u64(al['sql_id']) + u32(2) + bytes(56) + body)


def mk_mhii(ar):
    body = mhod_string(M_ARTIST_NAME, ar['name'])
    return (b'mhii' + u32(80) + u32(80 + len(body)) + u32(1) + u32(ar['id'])
            + u64(ar['sql_id']) + u32(2) + bytes(48) + body)


# --------------------------------------------------------------------------
# the whole file
# --------------------------------------------------------------------------

def assign_ids(songs, guid):
    """Give every song its record id, and its album's and artist's. Ids rise
    in record order. Returns (albums, artists)."""
    albums, artists = {}, {}
    for i, s in enumerate(songs):
        s['id'] = FIRST_TRACK_ID + i
        if s['album']:
            who = s['album_artist'] or s['artist']
            k = (s['album'], who)
            if k not in albums:
                albums[k] = {'id': len(albums) + 1, 'sql_id': stable_id(guid, 'album', *k),
                             'album': s['album'], 'artist': who}
            s['album_id'] = albums[k]['id']
        else:
            s['album_id'] = 0
        if s['artist']:
            if s['artist'] not in artists:
                artists[s['artist']] = {'id': len(artists) + 1, 'sql_id': stable_id(guid, 'artist', s['artist']),
                                        'name': s['artist']}
            s['artist_id'] = artists[s['artist']]['id']
        else:
            s['artist_id'] = 0
    return list(albums.values()), list(artists.values())


def assign_covers(songs, covers):
    """Sparse artwork: songs with the same cover share one artwork id, handed
    out from 0x64 in song order. covers: {song key: cover}. Returns the
    entries ipod_artwork.build_artwork_db takes."""
    entries, seen = [], {}
    for s in songs:
        cover = (covers or {}).get(s['key'])
        if not cover:
            s['image_id'] = 0
            continue
        e = seen.get(cover['key'])
        if e is None:
            e = {'id': ARTWORK_MIN_ID + len(entries), 'song_id': s['dbid'], 'cover': cover}
            seen[cover['key']] = e
            entries.append(e)
        s['image_id'], s['image_size'] = e['id'], cover['size']
    return entries


def build(songs, albums, artists, playlists, orders, guid, name, now=None):
    """A signed iTunesDB. songs: prepared songs, with the
    albums and artists assign_ids gave them.
    playlists: [(name, [record id...])]. orders: see mk_sort_tables."""
    t = mac_time(int(time.time()) if now is None else now)
    tables = mk_sort_tables(len(songs), orders) if songs else []
    lists = [mk_playlist(name, [s['id'] for s in songs], stable_id(guid, 'master'), t, True, tables)]
    for i, (pname, ids) in enumerate(playlists):
        lists.append(mk_playlist(pname, ids, stable_id(guid, 'playlist', i, pname), t))
    lists = b''.join([mk_list(b'mhlp', len(lists))] + lists)
    body = b''.join([
        mk_mhsd(1, mk_list(b'mhlt', len(songs)) + b''.join(mk_mhit(s, t) for s in songs)),
        mk_mhsd(3, lists),
        mk_mhsd(2, lists),
        mk_mhsd(4, mk_list(b'mhla', len(albums)) + b''.join(mk_mhia(a) for a in albums)),
        mk_mhsd(8, mk_list(b'mhli', len(artists)) + b''.join(mk_mhii(a) for a in artists)),
        mk_mhsd(6, mk_list(b'mhlt', 0)),
        mk_mhsd(10, mk_list(b'mhlt', 0)),
        mk_mhsd(5, mk_list(b'mhlp', 0)),
    ])
    h = bytearray(244)
    h[0:4] = b'mhbd'
    struct.pack_into('<IIIII', h, 4, 244, 244 + len(body), 1, 0x30, 8)   # 1 = not compressed; version; children
    struct.pack_into('<Q', h, 0x18, stable_id(guid, 'database'))
    struct.pack_into('<H', h, 0x20, 1)                                  # platform: Mac
    h[0x46:0x48] = b'en'
    struct.pack_into('<Q', h, 0x48, stable_id(guid, 'library'))
    db = h + body
    sign(db, guid)
    return bytes(db)
