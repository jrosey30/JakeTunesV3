#!/usr/bin/env python3
"""Make a public fixture from a real iPod's song list (Brief 270, package A).

The repository is public. A fixture keeps what a writer test needs from a real
device (which records there are, their header sizes, how many songs, playlists
and albums, which playlists hold how many songs, the file kinds) and nothing
that says what Jake owns or plays:

  * Every string is replaced: titles, artists, albums, genres, playlist names,
    the iPod's own name, names made only of punctuation. The new text is made
    up and has its own length. The same real text always becomes the same new
    text, so an album's songs still share an album. Only a leading "The ",
    "A " or "An " stays (the writer sorts on it), and a name mostly in another
    script is made from a fixed alphabet of that script (SCRIPTS below), never
    from the letters the real names used.
  * File paths get a new folder and a new number.
  * Songs, albums and playlists are put in a new order, and so are the songs
    inside every playlist: the real order was alphabetical or by rank. The
    order comes from a private salt kept with the real files, so it can't be
    worked back from this script.
  * Every id is new, the same way everywhere it is used: song ids, the 64-bit
    ids, playlist ids, the database's own ids.
  * Each song's length, size, year, track number and dates are made up; its
    play count and rating are 0; its bit rate is rounded to the nearest 64.
  * The sort indexes are replaced by 0..n-1.
  * Play Counts is made up too: the real header's layout (header size, row
    size, row count) with invented rows.

Anything this doesn't know how to replace stops the run: a string encoding it
doesn't know, a record kind it doesn't know, a header field that differs from
song to song and has no rule here.

Usage: make_fixture.py <name> <real iTunesDB> <real Play Counts> <out dir> <salt file>
The salt file holds 32 or more random bytes and stays with the real files,
outside the repository. The same input and salt always give the same output.
Check the result with verify_fixture.py before it goes anywhere public.
"""
import gzip
import hashlib
import os
import random
import re
import struct
import sys
import unicodedata

LISTS = {b'mhlt': b'mhit', b'mhlp': b'mhyp', b'mhla': b'mhia'}
CONTAINERS = {b'mhbd', b'mhsd', b'mhit', b'mhyp', b'mhip', b'mhia'}
FILE_KINDS = {'AAC audio file', 'MPEG audio file', 'Apple Lossless audio file', 'AIFF audio file', 'WAV audio file'}
ARTICLES = ('The ', 'A ', 'An ')
T0 = 3_850_000_000          # one made-up date (Mac epoch seconds) for every date field
# A made-up name in another script is drawn from these, whatever letters the real names used.
SCRIPTS = {
    'HEBREW': [chr(c) for c in range(0x05D0, 0x05EB)],
    'CYRILLIC': [chr(c) for c in range(0x0430, 0x0450)],
    'GREEK': [chr(c) for c in range(0x03B1, 0x03CA) if c != 0x03C2],
    'ARABIC': [chr(c) for c in range(0x0627, 0x064B) if c != 0x0640],
    'HIRAGANA': [chr(c) for c in range(0x3042, 0x3094)],
    'KATAKANA': [chr(c) for c in range(0x30A2, 0x30F5)],
    'HANGUL': [chr(c) for c in range(0xAC00, 0xAC00 + 28 * 60, 28)],
    'CJK': [chr(c) for c in range(0x4E00, 0x4E80)],
}


def script_of(text):
    """The script most of a name's letters are in, when SCRIPTS has it; else None."""
    seen = {}
    for c in text:
        if ord(c) > 0xFF:
            first = unicodedata.name(c, '').split(' ')[0]
            if first in SCRIPTS:
                seen[first] = seen.get(first, 0) + 1
    return max(seen, key=seen.get) if seen and sum(seen.values()) * 2 > len(text) else None


PATH = re.compile(r'^:iPod_Control:Music:F\d\d:[^:]+(\.[A-Za-z0-9]{2,4})$')


class Node:
    __slots__ = ('magic', 'hdr', 'kids', 'body')

    def __init__(self, magic, hdr, kids=None, body=None):
        self.magic, self.hdr, self.kids, self.body = magic, bytearray(hdr), kids, body

    def u32(self, off):
        return struct.unpack_from('<I', self.hdr, off)[0]

    def put32(self, off, v):
        struct.pack_into('<I', self.hdr, off, v & 0xFFFFFFFF)

    def put64(self, off, v):
        struct.pack_into('<Q', self.hdr, off, v & 0xFFFFFFFFFFFFFFFF)


def parse(buf, pos):
    magic = bytes(buf[pos:pos + 4])
    hlen, third = struct.unpack_from('<II', buf, pos + 4)
    if magic == b'mhod':
        return Node(magic, buf[pos:pos + hlen], body=bytes(buf[pos + hlen:pos + third])), pos + third
    if magic in LISTS:
        kids, at = [], pos + hlen
        for _ in range(third):
            kid, at = parse(buf, at)
            if kid.magic != LISTS[magic]:
                raise ValueError(f'{kid.magic!r} inside {magic!r} at 0x{at:x}')
            kids.append(kid)
        return Node(magic, buf[pos:pos + hlen], kids=kids), at
    if magic in CONTAINERS:
        kids, at, end = [], pos + hlen, pos + third
        while at < end:
            kid, at = parse(buf, at)
            kids.append(kid)
        if at != end:
            raise ValueError(f'{magic!r} at 0x{pos:x} ends at 0x{at:x}, its header says 0x{end:x}')
        return Node(magic, buf[pos:pos + hlen], kids=kids), end
    raise ValueError(f'a record this tool does not know at 0x{pos:x}: {magic!r}')


def build(node):
    if node.magic == b'mhod':
        struct.pack_into('<I', node.hdr, 8, len(node.hdr) + len(node.body))
        return bytes(node.hdr) + node.body
    inner = b''.join(build(k) for k in node.kids)
    struct.pack_into('<I', node.hdr, 8, len(node.kids) if node.magic in LISTS else len(node.hdr) + len(inner))
    return bytes(node.hdr) + inner


def mhod_type(node):
    return struct.unpack_from('<I', node.hdr, 12)[0]


def read_string(node):
    """The text of a string record; None for an empty one."""
    if len(node.body) < 16:
        raise ValueError('string record too short')
    encoding, blen = struct.unpack_from('<II', node.body, 0)
    if blen == 0:
        return None
    if encoding != 1 or blen % 2 or 16 + blen != len(node.body):
        raise ValueError(f'a string this tool cannot replace (type {mhod_type(node)}, encoding {encoding}, {blen} bytes)')
    return node.body[16:16 + blen].decode('utf-16-le')


def write_string(node, text):
    raw = text.encode('utf-16-le')
    node.body = node.body[:4] + struct.pack('<I', len(raw)) + node.body[8:16] + raw


class Masker:
    """Real text → made-up text. The same real text gives the same made-up text."""
    CONS, VOW = 'bdfgklmnprstvz', 'aeiou'

    TAG = 'bcdfghjklmnpqrstvwxz'     # no vowels and no digits: a tag can't spell a name or a year

    def __init__(self, seed, real):
        self.seed, self.seen, self.files = seed, {}, 0
        # No made-up text may hold a real name of 4 or more characters, even by chance.
        self.real = {}
        for text in real:
            if len(text) >= 4:
                self.real.setdefault(len(text), set()).add(text.lower())

    def tag(self, n):
        out = ''
        while True:
            out = self.TAG[n % 20] + out
            n //= 20
            if not n:
                return out.capitalize()

    def file_name(self):
        while True:
            self.files += 1
            made = 'S' + self.tag(160000 + self.files).upper()
            if not self.holds_a_real_name(made):
                return made

    def holds_a_real_name(self, made):
        low = made.lower()
        return any(low[i:i + size] in names for size, names in self.real.items() for i in range(len(low) - size + 1))

    def word(self, rng):
        return ''.join(rng.choice(self.CONS) + rng.choice(self.VOW) for _ in range(rng.randint(2, 4))).capitalize()

    def __call__(self, text):
        if text in self.seen:
            return self.seen[text]
        n = len(self.seen)
        article = next((a for a in ARTICLES if text.startswith(a) and len(text) > len(a)), '')
        script = script_of(text)
        for attempt in range(200):
            rng = random.Random(hashlib.sha256(f'{self.seed}|text|{n}|{attempt}'.encode()).digest())
            if script and attempt < 100:
                made = ''.join(rng.choice(SCRIPTS[script]) for _ in range(rng.randint(2, 9)))
            else:
                made = ' '.join(self.word(rng) for _ in range(rng.randint(1, 4)))
            # The tag keeps two different real names from ever becoming one made-up name.
            made = f'{article}{made} {self.tag(n)}'
            if not self.holds_a_real_name(made):
                self.seen[text] = made
                return made
        raise ValueError('could not make up a name that holds no real one')


def strings_in(node, out):
    if node.magic == b'mhod':
        t = mhod_type(node)
        if t < 50 or t >= 200:
            s = read_string(node)
            if s is not None:
                out.append((t, s))
    else:
        for k in node.kids:
            strings_in(k, out)


# What happens to each 4-byte field of a song's header that differs from song to song.
SONG_FIELDS_KEPT = {0x0C, 0x18, 0x1C, 0x3C, 0x7C, 0xA4}   # record count, file kind, flags, sample rate, cover flags
SONG_FIELDS_MADE_UP = {0x10, 0x20, 0x24, 0x28, 0x2C, 0x30, 0x34, 0x38, 0x50, 0x54, 0x58, 0x68,
                       0x6C, 0x70, 0x80, 0x94, 0x98, 0xA8, 0xAC}


def make(name, data, salt):
    root, end = parse(data, 0)
    if root.magic != b'mhbd' or end != len(data) or build(parse(data, 0)[0]) != bytes(data):
        raise ValueError('this file does not read back byte for byte: not a song list this tool knows')
    lists = {sd.kids[0].magic: sd.kids[0] for sd in root.kids}
    if set(lists) != set(LISTS) or any(len(sd.kids) != 1 for sd in root.kids):
        raise ValueError(f'expected one song list, one playlist list and one album list, found {sorted(lists)}')
    songs, playlists, albums = lists[b'mhlt'].kids, lists[b'mhlp'].kids, lists[b'mhla'].kids
    rng = random.Random(hashlib.sha256(f'jaketunes-fixture|{salt}|{name}'.encode()).digest())

    # A header field that differs between songs and has no rule here stops the run.
    hlen = len(songs[0].hdr)
    for off in range(12, hlen, 4):
        if len({bytes(s.hdr[off:off + 4]) for s in songs}) > 1 and off not in SONG_FIELDS_KEPT | SONG_FIELDS_MADE_UP:
            raise ValueError(f'song header field 0x{off:x} differs between songs and this tool has no rule for it')
    if hlen != 0xD4 or any(len(s.hdr) != hlen for s in songs):
        raise ValueError(f'a song header size this tool does not know: {hlen}')

    found = []
    strings_in(root, found)
    mask = Masker(f'{salt}|{name}', [s for _, s in found] + [s.rsplit(':', 1)[-1].rsplit('.', 1)[0] for t, s in found if t == 2])

    # ── Songs: a new order, new ids, made-up numbers ──
    real_lengths, real_sizes = {s.u32(0x28) for s in songs}, {s.u32(0x24) for s in songs}
    rng.shuffle(songs)
    new_id, covers = {}, {}
    for i, s in enumerate(songs):
        new_id[s.u32(0x10)] = 10000 + i
        s.put32(0x10, 10000 + i)
        s.hdr[0x1F] = 0                                             # rating
        kbps = max(64, round(s.u32(0x38) / 64) * 64)
        while True:                                                 # never a length or a size any real song has
            length = rng.randint(95_000, 410_000)
            size = length // 1000 * kbps * 125 + rng.randint(0, 9999)
            if length not in real_lengths and size not in real_sizes:
                break
        s.put32(0x20, T0)                                           # modified
        s.put32(0x24, size)
        s.put32(0x28, length)
        track = rng.randint(1, 14)
        s.put32(0x2C, track)
        s.put32(0x30, max(track, rng.randint(8, 16)) if s.u32(0x30) else 0)
        s.put32(0x34, rng.randint(1965, 2025) if s.u32(0x34) else 0)
        s.put32(0x38, kbps)
        for off in (0x50, 0x54, 0x58):                              # plays, last played
            s.put32(off, 0)
        s.put32(0x68, T0)                                           # added
        dbid = 0x8000000000000000 | int.from_bytes(hashlib.sha256(f'{salt}|{name}|dbid|{i}'.encode()).digest()[:7], 'big')
        for off in (0x6C, 0x94, 0xA8):
            s.put64(off, dbid)
        if s.u32(0x80):                                             # a cover's id: one per real value
            s.put32(0x80, covers.setdefault(s.u32(0x80), 0x7A000000 + len(covers)))
        for k in s.kids:
            t = mhod_type(k)
            if k.magic != b'mhod' or not (t < 50):
                raise ValueError(f'a record inside a song this tool does not know: {k.magic!r} type {t}')
            text = read_string(k)
            if text is None:
                continue
            if t == 2:
                m = PATH.match(text)
                if not m:
                    raise ValueError('a file path in a shape this tool does not know')
                write_string(k, f':iPod_Control:Music:F{i % 50:02d}:{mask.file_name()}{m.group(1).lower()}')
            elif t == 6:
                if text not in FILE_KINDS:
                    raise ValueError('a file kind this tool does not know')
            elif t in (15, 16):
                raise ValueError('a podcast address: this tool does not replace those')
            else:
                write_string(k, mask(text))

    # ── Albums: a new order, renumbered, the same made-up names as the songs carry ──
    first_album = min(a.u32(0x10) for a in albums) if albums else 0
    if sorted(a.u32(0x10) for a in albums) != list(range(first_album, first_album + len(albums))):
        raise ValueError('album ids are not a plain run: this tool has no rule for them')
    rng.shuffle(albums)
    for i, a in enumerate(albums):
        a.put32(0x10, first_album + i)
        for k in a.kids:
            if k.magic != b'mhod' or mhod_type(k) not in (200, 201, 202):
                raise ValueError('a record inside an album this tool does not know')
            text = read_string(k)
            if text is not None:
                write_string(k, mask(text))

    # ── Playlists: the master first, the rest in a new order; songs inside in a new order ──
    if not playlists or playlists[0].u32(0x14) & 0xFF != 1 or any(p.u32(0x14) & 0xFF for p in playlists[1:]):
        raise ValueError('the first playlist is not the master, or there are two')
    rest = playlists[1:]
    rng.shuffle(rest)
    playlists[1:] = rest
    slot_ids = {}
    for n, p in enumerate(playlists):
        p.put32(0x18, T0)
        p.put64(0x1C, 0x4000000000000000 | int.from_bytes(hashlib.sha256(f'{salt}|{name}|playlist|{n}'.encode()).digest()[:7], 'big'))
        if p.u32(0x58) or p.u32(0x5C):
            p.put64(0x58, 0x4000000000000000 | int.from_bytes(hashlib.sha256(f'{salt}|{name}|playlist-b|{n}'.encode()).digest()[:7], 'big'))
        heads = [k for k in p.kids if k.magic == b'mhod']
        items = [k for k in p.kids if k.magic == b'mhip']
        if len(heads) + len(items) != len(p.kids) or p.kids[:len(heads)] != heads:
            raise ValueError('a playlist laid out in a way this tool does not know')
        for k in heads:
            t = mhod_type(k)
            if t == 1:
                write_string(k, 'Sim iPod' if n == 0 else f'Sim Playlist {mask.tag(n)}')
            elif t == 52:
                kind, count = struct.unpack_from('<II', k.body, 0)
                if len(k.body) != 48 + 4 * count or count != len(songs) or sorted(struct.unpack_from(f'<{count}I', k.body, 48)) != list(range(count)):
                    raise ValueError('a sort index in a shape this tool does not know')
                k.body = k.body[:48] + struct.pack(f'<{count}I', *range(count))
            elif t not in (100, 102):
                raise ValueError(f'a playlist record this tool does not know: type {t}')
        for it in items:
            if it.u32(0x18) not in new_id:
                raise ValueError('a playlist names a song that is not in the song list')
            it.put32(0x18, new_id[it.u32(0x18)])
        if n == 0:
            items.sort(key=lambda it: it.u32(0x18))
        else:
            rng.shuffle(items)
        for pos, it in enumerate(items):
            it.put32(0x1C, T0)                                      # when the entry was added
            it.put32(0x14, slot_ids.setdefault(it.u32(0x14), 0x200000 + len(slot_ids)))
            if len(it.kids) != 1 or it.kids[0].magic != b'mhod' or mhod_type(it.kids[0]) != 100 or len(it.kids[0].body) != 20:
                raise ValueError('a playlist entry laid out in a way this tool does not know')
            it.kids[0].body = struct.pack('<I', pos + 1) + bytes(16)
        p.kids[:] = heads + items

    # ── The database's own ids ──
    root.put64(0x18, 0x4A54464958545552)                            # "JTFIXTUR"
    if root.u32(0x24) or root.u32(0x28):
        root.put64(0x24, 0x4A54464958545553)
    if root.u32(0x48) or root.u32(0x4C):
        root.put64(0x48, 0x4A54464958545554)
    for off in (0x20, 0x50, 0x54):
        if root.u32(off) > 0xFFFF:
            root.put32(off, 0x01010101)
    root.put32(0x6C, 0)                                             # time zone
    return build(root), len(songs), len(mask.seen)


def make_play_counts(name, real, songs, salt):
    magic, hlen, entry, count = struct.unpack_from('<4sIII', real, 0)
    if magic != b'mhdp' or hlen < 16 or entry < 12 or len(real) != hlen + entry * count or count != songs:
        raise ValueError('a Play Counts file in a shape this tool does not know')
    rng = random.Random(hashlib.sha256(f'jaketunes-fixture|{salt}|{name}|plays'.encode()).digest())
    out = bytearray(struct.pack('<4sIII', magic, hlen, entry, count) + bytes(hlen - 16))
    for _ in range(count):
        plays = rng.choice((0, 0, 0, 0, 0, 0, 1, 1, 2, 5))
        row = bytearray(entry)
        struct.pack_into('<II', row, 0, plays, T0 if plays else 0)
        out += row
    return bytes(out)


if __name__ == '__main__':
    name, db_path, pc_path, out_dir, salt_path = sys.argv[1:6]
    salt_bytes = open(salt_path, 'rb').read()
    if len(salt_bytes) < 32:
        sys.exit('the salt file must hold 32 or more random bytes')
    salt = hashlib.sha256(salt_bytes).hexdigest()
    db, songs, strings = make(name, open(db_path, 'rb').read(), salt)
    pc = make_play_counts(name, open(pc_path, 'rb').read(), songs, salt)
    os.makedirs(out_dir, exist_ok=True)
    for file, raw in (('iTunesDB.gz', db), ('PlayCounts.gz', pc)):
        with open(os.path.join(out_dir, file), 'wb') as f:
            f.write(gzip.compress(raw, mtime=0))
    print(f'{name}: {songs} songs, {strings} distinct names replaced, {len(db)} + {len(pc)} bytes')
