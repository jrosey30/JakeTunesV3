#!/usr/bin/env python3
"""The "hash58" signature an iPod classic wants in its song list.

An iPod classic (and the nanos of the same years) only takes an iTunesDB
whose header carries a 20-byte signature at 0x58: an HMAC-SHA1 over the
whole file, keyed from the iPod's own 16-hex-digit FireWire GUID. This
module works that signature out and puts it in a COPY of the song list.

Brief 270, package D, slice 1. Nothing in the app calls this yet: no
writer signs, and the classic stays refused. The six baseline song
lists stay unsigned.

This is a port of libgpod's itdb_hash58.c (generate_key,
itdb_compute_hash, itdb_hash58_write_hash). The three tables below were
cut from that file by a script, not typed, and the port is held to
vectors made by compiling that C file unchanged
(core/tests/fixtures/hash58-vectors.json, core/tests/test_ipod_hash58.py).
It proves the bytes match libgpod's. It does not prove an iPod takes
them: only a real classic can.

Standard library only.

    python3 core/ipod_hash58.py sign --guid 0123456789ABCDEF --in iTunesDB --out iTunesDB.signed

The original file's notice, kept as its licence asks:

|  Copyright (C) 2007 Christophe Fergeau <teuf@gnome.org>
|
|  The code in this file is heavily based on the proof-of-concept code
|  written by wtbw
|
| Redistribution and use in source and binary forms, with or without
| modification, are permitted provided that the following conditions are met:
|
|   1. Redistributions of source code must retain the above copyright
| notice, this list of conditions and the following disclaimer.
|   2. Redistributions in binary form must reproduce the above copyright
| notice, this list of conditions and the following disclaimer in the
| documentation and/or other materials provided with the distribution.
|   3. The name of the author may not be used to endorse or promote
| products derived from this software without specific prior written
| permission.
|
| THIS SOFTWARE IS PROVIDED BY THE AUTHOR ``AS IS'' AND ANY EXPRESS OR
| IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES
| OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED.
| IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY DIRECT, INDIRECT,
| INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING,
| BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS
| OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND
| ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
| OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT
| OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY
| OF SUCH DAMAGE.
|
|
|  iTunes and iPod are trademarks of Apple
|
|  This product is not supported/written/published by Apple!
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import struct
import sys
import tempfile

# ── The mhbd header fields the signature touches (libgpod's MhbdHeader) ─────

MAGIC = b'mhbd'
HEADER_LEN_OFFSET = 0x04   # u32 LE: length of the mhbd header
TOTAL_LEN_OFFSET = 0x08    # u32 LE: length of the whole song list
DB_ID_OFFSET, DB_ID_LEN = 0x18, 8       # zero while hashing, then put back
SCHEME_OFFSET = 0x30                    # u16 LE: 1 = hash58. Set BEFORE hashing, and it stays.
UNK32_OFFSET, UNK32_LEN = 0x32, 20      # zero while hashing, then put back
HASH_OFFSET, HASH_LEN = 0x58, 20        # zero while hashing, then the signature
MIN_LEN = 0x6C                          # the hash ends here; libgpod refuses anything shorter
SCHEME_HASH58 = 1
KEY_LEN = 64

# ── libgpod's tables: table1, table2 and fixed, in its order ────────────────

_TABLE1 = bytes.fromhex(
    '637c777bf26b6fc53001672bfed7ab76ca82c97dfa5947f0add4a2af9ca472c0'
    'b7fd9326363ff7cc34a5e5f171d8311504c723c31896059a071280e2eb27b275'
    '09832c1a1b6e5aa0523bd6b329e32f8453d100ed20fcb15b6acbbe394a4c58cf'
    'd0efaafb434d338545f9027f503c9fa851a3408f929d38f5bcb6da2110fff3d2'
    'cd0c13ec5f974417c4a77e3d645d197360814fdc222a908846eeb814de5e0bdb'
    'e0323a0a4906245cc2d3ac629195e479e7c8376d8dd54ea96c56f4ea657aae08'
    'ba78252e1ca6b4c6e8dd741f4bbd8b8a703eb5664803f60e613557b986c11d9e'
    'e1f8981169d98e949b1e87e9ce5528df8ca1890dbfe6426841992d0fb054bb16'
)
_TABLE2 = bytes.fromhex(
    '52096ad53036a538bf40a39e81f3d7fb7ce339829b2fff87348e4344c4dee9cb'
    '547b9432a6c2233dee4c950b42fac34e082ea16628d924b2765ba2496d8bd125'
    '72f8f66486689816d4a45ccc5d65b6926c704850fdedb9da5e154657a78d9d84'
    '90d8ab008cbcd30af7e45805b8b34506d02c1e8fca3f0f02c1afbd0301138a6b'
    '3a9111414f67dcea97f2cfcef0b4e67396ac7422e7ad3585e2f937e81c75df6e'
    '47f11a711d29c5896fb7620eaa18be1bfc563e4bc6d279209adbc0fe78cd5af4'
    '1fdda8338807c731b11210592780ec5f60517fa919b54a0d2de57a9f93c99cef'
    'a0e03b4dae2af5b0c8ebbb3c83539961172b047eba77d626e169146355210c7d'
)
_FIXED = bytes.fromhex(
    '6723fe304533f890992107c1d012b2a10781'
)

_GUID = re.compile(r'[0-9A-Fa-f]{16}\Z')


class Hash58Error(ValueError):
    """A song list or GUID this module will not sign with."""


def _guid_bytes(guid_hex) -> bytes:
    """The GUID's eight bytes, in the order its sixteen digits are written.

    libgpod's own parser also takes a leading "0x", fewer digits (padded
    with zero bytes at the end) and more (it reads only the first eight
    bytes). A short or padded GUID still makes a key, only not this iPod's,
    so here it is sixteen hex digits or nothing. The caller strips a "0x".
    """
    if not isinstance(guid_hex, str) or not _GUID.match(guid_hex):
        raise Hash58Error('the GUID must be exactly 16 hex digits')
    return bytes.fromhex(guid_hex)


def _gcd(a: int, b: int) -> int:
    while True:
        a = a % b
        if a == 0:
            return b
        b = b % a
        if b == 0:
            return a


def _lcm(a: int, b: int) -> int:
    if a == 0 or b == 0:
        return 1
    return (a * b) // _gcd(a, b)


def derive_key(guid_hex: str) -> bytes:
    """libgpod's generate_key: the 64-byte HMAC key for one iPod.

    The least common multiple of each of the first four byte pairs goes
    through both tables, high byte then low; SHA-1 of the fixed bytes and
    those sixteen is the key's first 20 bytes, and the other 44 are zero.
    """
    fwid = _guid_bytes(guid_hex)
    y = bytearray(16)
    for i in range(4):
        cur = _lcm(fwid[i * 2], fwid[i * 2 + 1])
        hi, lo = (cur & 0xFF00) >> 8, cur & 0xFF
        y[i * 4] = _TABLE1[hi]
        y[i * 4 + 1] = _TABLE2[hi]
        y[i * 4 + 2] = _TABLE1[lo]
        y[i * 4 + 3] = _TABLE2[lo]
    digest = hashlib.sha1(_FIXED + bytes(y)).digest()
    return digest + bytes(KEY_LEN - len(digest))


def raw_hash(guid_hex: str, data) -> bytes:
    """libgpod's itdb_compute_hash: HMAC-SHA1 of `data` exactly as given.

    No field is zeroed here. `compute_hash` is the one for a song list.
    """
    key = derive_key(guid_hex)
    inner = hashlib.sha1(bytes(b ^ 0x36 for b in key))
    inner.update(data)
    outer = hashlib.sha1(bytes(b ^ 0x5C for b in key))
    outer.update(inner.digest())
    return outer.digest()


def _check(db) -> None:
    if not isinstance(db, (bytes, bytearray, memoryview)):
        raise Hash58Error('the song list must be bytes')
    if bytes(db[:4]) != MAGIC:
        raise Hash58Error('not a song list: it does not start with "mhbd"')
    if len(db) < MIN_LEN:
        raise Hash58Error(f'the song list is {len(db)} bytes; a signature needs {MIN_LEN}')
    header_len, total_len = struct.unpack_from('<II', db, HEADER_LEN_OFFSET)
    # An older header (0x68 bytes) ends before the hash does: the hash
    # would be written over the first record after it.
    if header_len < MIN_LEN:
        raise Hash58Error(f'the header is {header_len} bytes; a signature needs {MIN_LEN}')
    if header_len > len(db):
        raise Hash58Error(f'the header says {header_len} bytes and the song list has {len(db)}')
    # libgpod does not look at this. A cut-off or padded file must not be
    # signed as if it were whole.
    if total_len != len(db):
        raise Hash58Error(f'the header says the song list is {total_len} bytes and it is {len(db)}')


def _prepared(db) -> bytearray:
    """A copy as libgpod hashes it: three fields zero, scheme 1."""
    _check(db)
    buf = bytearray(db)
    buf[DB_ID_OFFSET:DB_ID_OFFSET + DB_ID_LEN] = bytes(DB_ID_LEN)
    buf[UNK32_OFFSET:UNK32_OFFSET + UNK32_LEN] = bytes(UNK32_LEN)
    buf[HASH_OFFSET:HASH_OFFSET + HASH_LEN] = bytes(HASH_LEN)
    struct.pack_into('<H', buf, SCHEME_OFFSET, SCHEME_HASH58)
    return buf


def compute_hash(guid_hex: str, db_bytes) -> bytes:
    """The 20-byte signature this song list should carry for this iPod.

    Worked out on a copy, the way itdb_hash58_write_hash does it: the db id
    (0x18, 8 bytes), the 20 bytes at 0x32 and the hash itself (0x58) are
    zero, and the scheme at 0x30 is 1, whatever the file holds there now.
    So it gives the same answer for a list before and after signing.
    """
    _guid_bytes(guid_hex)
    return raw_hash(guid_hex, _prepared(db_bytes))


def sign(db_bytes, guid_hex: str) -> bytes:
    """A signed copy of the song list. The one handed in is not changed.

    Only two fields differ from the input: the scheme at 0x30 becomes 1 and
    the hash goes in at 0x58. The db id and the bytes at 0x32 are kept.
    """
    _guid_bytes(guid_hex)
    prepared = _prepared(db_bytes)
    digest = raw_hash(guid_hex, prepared)
    out = bytearray(db_bytes)
    struct.pack_into('<H', out, SCHEME_OFFSET, SCHEME_HASH58)
    out[HASH_OFFSET:HASH_OFFSET + HASH_LEN] = digest
    return bytes(out)


def is_signed_for(db_bytes, guid_hex: str) -> bool:
    """True when the list says scheme 1 and carries this iPod's signature."""
    expected = compute_hash(guid_hex, db_bytes)
    scheme = struct.unpack_from('<H', db_bytes, SCHEME_OFFSET)[0]
    return scheme == SCHEME_HASH58 and bytes(db_bytes[HASH_OFFSET:HASH_OFFSET + HASH_LEN]) == expected


# ── Command line ────────────────────────────────────────────────────────────

def _same_file(a: str, b: str) -> bool:
    try:
        return os.path.samefile(a, b)
    except OSError:
        return os.path.realpath(a) == os.path.realpath(b)


def sign_file(in_path: str, out_path: str, guid_hex: str) -> bytes:
    """Sign the file at in_path into out_path. Returns the signature.

    The input is never written. The result goes to a temp file beside
    out_path, is read back and checked, then renamed into place.
    """
    _guid_bytes(guid_hex)
    if _same_file(in_path, out_path):
        raise Hash58Error('the output is the input: this never signs a file in place')
    with open(in_path, 'rb') as fh:
        signed = sign(fh.read(), guid_hex)
    directory = os.path.dirname(os.path.abspath(out_path))
    fd, tmp = tempfile.mkstemp(dir=directory, prefix=os.path.basename(out_path) + '.', suffix='.tmp')
    try:
        with os.fdopen(fd, 'wb') as fh:
            fh.write(signed)
            fh.flush()
            os.fsync(fh.fileno())
        with open(tmp, 'rb') as fh:
            landed = fh.read()
        if landed != signed or not is_signed_for(landed, guid_hex):
            raise OSError('the signed copy did not read back as written')
        os.replace(tmp, out_path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise
    return signed[HASH_OFFSET:HASH_OFFSET + HASH_LEN]


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description='Sign a copy of an iPod song list (hash58).')
    sub = parser.add_subparsers(dest='command', required=True)
    s = sub.add_parser('sign', help='write a signed copy; the input is never changed')
    s.add_argument('--guid', required=True, help="the iPod's FireWire GUID: 16 hex digits")
    s.add_argument('--in', dest='in_path', required=True, help='the song list to sign')
    s.add_argument('--out', dest='out_path', required=True, help='where the signed copy goes (not the input)')
    args = parser.parse_args(argv)
    try:
        digest = sign_file(args.in_path, args.out_path, args.guid)
    except Hash58Error as e:
        print(f'refused: {e}', file=sys.stderr)
        return 2
    except OSError as e:
        print(f'failed: {e}', file=sys.stderr)
        return 1
    print(json.dumps({'ok': True, 'out': args.out_path, 'hash': digest.hex()}))
    return 0


if __name__ == '__main__':
    sys.exit(main())
