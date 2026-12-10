"""core/ipod_hash58.py against libgpod's own answers.

Brief 270, package D, slice 1. fixtures/hash58-vectors.json was printed by
libgpod's itdb_hash58.c compiled unchanged (its "about" says how), so a
pass here means the Python port gives the C's bytes. It does not mean an
iPod classic takes them: no test on a Mac can say that.

Also here: the signer's refusals, the command line never writing its
input, and that nothing added in this slice signs or changes the six
baseline song lists.
"""
from __future__ import annotations

import gzip
import hashlib
import json
import os
import struct
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE))
import ipod_hash58 as h58  # noqa: E402

FIXTURES = Path(__file__).resolve().parent / 'fixtures'
VECTORS = json.loads((FIXTURES / 'hash58-vectors.json').read_text())
DEVICES = ['original', 'punkpod', 'y2kpod', 'indiesleaze', 'ibandcamp', 'gen1']
GUID = '0123456789ABCDEF'  # made up, as every GUID here is


def sha256(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def stream(seed: str, size: int) -> bytes:
    out = bytearray()
    block = 0
    while len(out) < size:
        out += hashlib.sha256(seed.encode('utf-8') + struct.pack('<Q', block)).digest()
        block += 1
    return bytes(out[:size])


_built: dict = {}


def build(spec: dict) -> bytes:
    """A fixture buffer, made again from its recipe and checked against its sha256."""
    if spec['name'] not in _built:
        buf = bytearray(stream(spec['seed'], spec['size']) if spec['fill'] == 'stream' else bytes(spec['size']))
        for patch in spec['patches']:
            raw = bytes.fromhex(patch['hex'])
            buf[patch['offset']:patch['offset'] + len(raw)] = raw
        data = bytes(buf)
        assert sha256(data) == spec['sha256'], f"{spec['name']}: the recipe no longer makes the buffer the C signed"
        if 'hex' in spec:
            assert data.hex() == spec['hex'], spec['name']
        _built[spec['name']] = data
    return _built[spec['name']]


def song_list(size: int = 400, header_len: int = 244, seed: str = 'jt-test') -> bytearray:
    """A made-up buffer the signer accepts."""
    buf = bytearray(stream(seed, size))
    buf[0:4] = b'mhbd'
    struct.pack_into('<II', buf, 4, header_len, size)
    return buf


class ReferenceVectors(unittest.TestCase):
    def test_the_fixture_is_the_size_the_brief_asked_for(self):
        self.assertGreaterEqual(len(VECTORS['keys']), 8)
        sizes = {d['size'] for d in VECTORS['databases']}
        self.assertIn(0x6C, sizes)
        self.assertIn(244, sizes)
        self.assertTrue(any(1000 < s < 10000 for s in sizes))
        self.assertTrue(any(s >= 1 << 20 for s in sizes))
        self.assertEqual(len(VECTORS['signed']), len(VECTORS['keys']) * len(VECTORS['databases']))
        self.assertEqual(len(VECTORS['raw']), len(VECTORS['keys']) * len(VECTORS['rawData']))
        self.assertIn(0, {d['size'] for d in VECTORS['rawData']})

    def test_tables_are_the_compiled_c_tables(self):
        self.assertEqual(h58._TABLE1.hex(), VECTORS['tables']['table1'])
        self.assertEqual(h58._TABLE2.hex(), VECTORS['tables']['table2'])
        self.assertEqual(h58._FIXED.hex(), VECTORS['tables']['fixed'])
        self.assertEqual((len(h58._TABLE1), len(h58._TABLE2), len(h58._FIXED)), (256, 256, 18))

    def test_every_key(self):
        for v in VECTORS['keys']:
            with self.subTest(guid=v['guid']):
                self.assertEqual(h58._guid_bytes(v['guid']).hex(), v['id'])
                key = h58.derive_key(v['guid'])
                self.assertEqual(len(key), 64)
                self.assertEqual(key.hex(), v['key'])

    def test_keys_for_every_byte_pair(self):
        # All 65536 pairs: every least common multiple, so every table entry the C can reach.
        all_keys = hashlib.sha256()
        for a in range(256):
            for b in range(256):
                all_keys.update(h58.derive_key(bytes([a, b, b, a, a, a, b, b]).hex()))
        self.assertEqual(all_keys.hexdigest(), VECTORS['keySweepSha256'])

    def test_every_raw_hash(self):
        data = {d['name']: build(d) for d in VECTORS['rawData']}
        for v in VECTORS['raw']:
            with self.subTest(guid=v['guid'], data=v['data']):
                self.assertEqual(h58.raw_hash(v['guid'], data[v['data']]).hex(), v['hash'])

    def test_every_signed_database(self):
        dbs = {d['name']: build(d) for d in VECTORS['databases']}
        for v in VECTORS['signed']:
            with self.subTest(guid=v['guid'], database=v['database']):
                db = dbs[v['database']]
                self.assertEqual(h58.compute_hash(v['guid'], db).hex(), v['hash'])
                signed = h58.sign(db, v['guid'])
                self.assertEqual(signed[:0x6C].hex(), v['signedHeader'])
                self.assertEqual(sha256(signed), v['signedSha256'])
                self.assertEqual(signed[0x58:0x6C].hex(), v['hash'])
                self.assertTrue(h58.is_signed_for(signed, v['guid']))

    def test_the_fields_zeroed_for_hashing_do_not_change_the_hash(self):
        # The same buffer with other bytes in the db id, at 0x32, in the hash and in the scheme.
        db = song_list(5000)
        other = bytearray(db)
        other[0x18:0x20] = bytes(8)
        other[0x30:0x32] = b'\x07\x00'
        other[0x32:0x46] = bytes(range(20))
        other[0x58:0x6C] = bytes(20)
        self.assertNotEqual(bytes(db), bytes(other))
        self.assertEqual(h58.compute_hash(GUID, db), h58.compute_hash(GUID, other))
        # Any other byte does change it, in the header or after it.
        for offset in (0x10, 0x17, 0x20, 0x2F, 0x46, 0x57, 0x6C, 0x72, 243, 244, 4999):
            moved = bytearray(db)
            moved[offset] ^= 1
            self.assertNotEqual(h58.compute_hash(GUID, db), h58.compute_hash(GUID, moved), hex(offset))


class Signing(unittest.TestCase):
    def test_sign_then_compute_round_trip(self):
        for size in (0x6C, 244, 245, 4096, 70001):
            with self.subTest(size=size):
                db = song_list(size, header_len=min(size, 244))
                signed = h58.sign(db, GUID)
                self.assertEqual(len(signed), size)
                self.assertEqual(struct.unpack_from('<H', signed, 0x30)[0], 1)
                self.assertEqual(signed[0x58:0x6C], h58.compute_hash(GUID, signed))
                self.assertEqual(signed[0x58:0x6C], h58.compute_hash(GUID, db))
                self.assertTrue(h58.is_signed_for(signed, GUID))
                self.assertFalse(h58.is_signed_for(signed, 'FEDCBA9876543210'))
                self.assertFalse(h58.is_signed_for(db, GUID))

    def test_signing_changes_only_the_scheme_and_the_hash(self):
        db = song_list(3000)
        signed = h58.sign(db, GUID)
        differing = {i for i in range(len(db)) if db[i] != signed[i]}
        self.assertTrue(differing <= set(range(0x30, 0x32)) | set(range(0x58, 0x6C)), sorted(differing))
        self.assertEqual(signed[0x18:0x20], db[0x18:0x20], 'the db id is put back')
        self.assertEqual(signed[0x32:0x46], db[0x32:0x46], 'the bytes at 0x32 are put back')

    def test_the_input_is_never_changed(self):
        db = song_list(2000)
        before = bytes(db)
        h58.sign(db, GUID)
        h58.compute_hash(GUID, db)
        h58.is_signed_for(db, GUID)
        self.assertEqual(bytes(db), before)
        self.assertIsInstance(h58.sign(db, GUID), bytes)
        self.assertEqual(h58.sign(memoryview(before), GUID), h58.sign(before, GUID))

    def test_signing_twice_is_stable(self):
        db = song_list(9000)
        once = h58.sign(db, GUID)
        self.assertEqual(h58.sign(once, GUID), once)
        self.assertEqual(h58.sign(db, GUID), once)
        # Signed for one iPod, then another: the same as signing for the other straight away.
        self.assertEqual(h58.sign(once, 'FEDCBA9876543210'), h58.sign(db, 'FEDCBA9876543210'))
        self.assertNotEqual(h58.sign(db, 'FEDCBA9876543210'), once)

    def test_a_change_after_signing_is_seen(self):
        signed = bytearray(h58.sign(song_list(3000), GUID))
        signed[2999] ^= 0x80
        self.assertFalse(h58.is_signed_for(signed, GUID))

    def test_guid_letters_in_either_case(self):
        db = song_list()
        self.assertEqual(h58.sign(db, 'abcdef0123456789'), h58.sign(db, 'ABCDEF0123456789'))
        self.assertEqual(h58.derive_key('abcdef0123456789'), h58.derive_key('AbCdEf0123456789'))


class Refusals(unittest.TestCase):
    def refused(self, db, guid=GUID, says=''):
        for call in (lambda: h58.sign(db, guid), lambda: h58.compute_hash(guid, db), lambda: h58.is_signed_for(db, guid)):
            with self.assertRaises(h58.Hash58Error) as caught:
                call()
            self.assertIn(says, str(caught.exception))

    def test_not_an_mhbd(self):
        db = song_list()
        db[0:4] = b'mhsd'
        self.refused(db, says='mhbd')
        self.refused(b'', says='mhbd')
        self.refused(b'mhb', says='mhbd')
        self.refused(bytes(400), says='mhbd')

    def test_shorter_than_0x6c(self):
        # libgpod refuses this size too ("iTunesDB file too small to write checksum").
        self.assertEqual(VECTORS['cRefusesShortBuffer'], {
            'size': 0x6B, 'signed': False, 'error': 'iTunesDB file too small to write checksum'})
        self.refused(song_list(0x6B, header_len=0x6B), says='song list is 107 bytes')
        self.refused(b'mhbd', says='song list is 4 bytes')
        h58.sign(song_list(0x6C, header_len=0x6C), GUID)  # one byte more is signed

    def test_a_header_shorter_than_0x6c(self):
        # An older 0x68-byte header: the hash would run into the record after it.
        self.refused(song_list(4000, header_len=0x68), says='header is 104')
        self.refused(song_list(4000, header_len=0), says='header is 0')
        h58.sign(song_list(4000, header_len=0x6C), GUID)

    def test_a_header_longer_than_the_song_list(self):
        self.refused(song_list(200, header_len=244), says='header says 244')

    def test_a_song_list_that_is_not_the_length_it_says(self):
        whole = song_list(4000)
        self.refused(whole[:3999], says='4000 bytes and it is 3999')
        self.refused(bytes(whole) + b'\x00', says='4000 bytes and it is 4001')

    def test_a_song_list_that_is_not_bytes(self):
        self.refused('mhbd' + 'x' * 400, says='bytes')
        self.refused(None, says='bytes')

    def test_a_guid_that_is_not_16_hex_digits(self):
        db = song_list()
        bad = ['', '0', '0123456789ABCDE', '0123456789ABCDEF0', '0123456789ABCDEF00', '0123456789ABCDEG',
               ' 123456789ABCDEF', '0123456789ABCDEF\n', '0123-4567-89AB-CD', '0123456789ABCDEF'.encode(),
               None, 0x0123456789ABCDEF, '０１２３４５６７８９ＡＢＣＤＥＦ']
        bad += [v['guid'] for v in VECTORS['cOnlyGuidForms']]
        for guid in bad:
            with self.subTest(guid=guid):
                self.refused(db, guid=guid, says='16 hex digits')
                for call in (h58.derive_key, lambda g: h58.raw_hash(g, b'x')):
                    with self.assertRaises(h58.Hash58Error):
                        call(guid)

    def test_what_libgpod_does_with_the_forms_refused_here(self):
        # For the wiring: libgpod takes "0x" + 16 digits as the same iPod, so the caller may strip it.
        # It also takes 8 digits (zero bytes after them) and 20 (reads the first 8 bytes only).
        forms = {v['guid']: v for v in VECTORS['cOnlyGuidForms']}
        for prefixed in ('0x0123456789abcdef', '0X0123456789ABCDEF'):
            self.assertTrue(forms[prefixed]['parsed'])
            self.assertEqual(h58.derive_key(prefixed[2:]).hex(), forms[prefixed]['key'])
        self.assertEqual(h58.derive_key('0123456700000000').hex(), forms['01234567']['key'])
        self.assertEqual(h58.derive_key('0123456789ABCDEF').hex(), forms['0123456789ABCDEF0011']['key'])
        for unparsed in ('012', '', 'xyz3456789ABCDEF'):
            self.assertFalse(forms[unparsed]['parsed'])


class CommandLine(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self._tmp.name)
        self.db = bytes(song_list(6000))
        self.src = self.dir / 'iTunesDB'
        self.src.write_bytes(self.db)

    def tearDown(self):
        self._tmp.cleanup()

    def run_cli(self, *args):
        env = dict(os.environ, PYTHONDONTWRITEBYTECODE='1')
        return subprocess.run([sys.executable, str(CORE / 'ipod_hash58.py'), *args],
                              capture_output=True, text=True, env=env)

    def only_the_input_is_left(self):
        self.assertEqual(sorted(p.name for p in self.dir.iterdir()), ['iTunesDB'])
        self.assertEqual(self.src.read_bytes(), self.db)

    def test_signs_into_another_file_and_leaves_the_input(self):
        out = self.dir / 'iTunesDB.signed'
        r = self.run_cli('sign', '--guid', GUID, '--in', str(self.src), '--out', str(out))
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(out.read_bytes(), h58.sign(self.db, GUID))
        self.assertEqual(self.src.read_bytes(), self.db)
        self.assertEqual(json.loads(r.stdout), {'ok': True, 'out': str(out), 'hash': h58.compute_hash(GUID, self.db).hex()})
        self.assertEqual(sorted(p.name for p in self.dir.iterdir()), ['iTunesDB', 'iTunesDB.signed'], 'no temp file left')
        self.assertNotIn(GUID, r.stdout + r.stderr)

    def test_replaces_an_output_that_is_already_there(self):
        out = self.dir / 'out'
        out.write_bytes(b'older')
        r = self.run_cli('sign', '--guid', GUID, '--in', str(self.src), '--out', str(out))
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(out.read_bytes(), h58.sign(self.db, GUID))

    def test_never_signs_in_place(self):
        link = self.dir / 'link'
        os.symlink(self.src, link)
        hard = self.dir / 'hard'
        os.link(self.src, hard)
        for out in (self.src, link, hard, self.dir / '.' / 'iTunesDB'):
            with self.subTest(out=out.name):
                r = self.run_cli('sign', '--guid', GUID, '--in', str(self.src), '--out', str(out))
                self.assertEqual(r.returncode, 2)
                self.assertIn('in place', r.stderr)
                self.assertEqual(self.src.read_bytes(), self.db)
        self.assertEqual(sorted(p.name for p in self.dir.iterdir()), ['hard', 'iTunesDB', 'link'])

    def test_refuses_a_bad_guid_and_writes_nothing(self):
        for guid in ('0123456789ABCDE', '0x0123456789ABCDEF', 'not-a-guid'):
            r = self.run_cli('sign', '--guid', guid, '--in', str(self.src), '--out', str(self.dir / 'out'))
            self.assertEqual(r.returncode, 2, guid)
            self.assertIn('16 hex digits', r.stderr)
            self.only_the_input_is_left()

    def test_refuses_a_file_that_is_not_a_song_list_and_writes_nothing(self):
        self.db = b'mhsd' + self.db[4:]
        self.src.write_bytes(self.db)
        r = self.run_cli('sign', '--guid', GUID, '--in', str(self.src), '--out', str(self.dir / 'out'))
        self.assertEqual(r.returncode, 2)
        self.assertIn('mhbd', r.stderr)
        self.only_the_input_is_left()

    def test_a_failed_write_leaves_no_temp_file_and_no_output(self):
        out = self.dir / 'out'
        real = os.replace

        def fails(*_):
            raise OSError('made-up failure')
        os.replace = fails
        try:
            with self.assertRaises(OSError):
                h58.sign_file(str(self.src), str(out), GUID)
        finally:
            os.replace = real
        self.only_the_input_is_left()
        self.assertEqual(h58.sign_file(str(self.src), str(out), GUID), h58.compute_hash(GUID, self.db))
        self.assertEqual(out.read_bytes(), h58.sign(self.db, GUID))

    def test_a_missing_input_is_a_failure_not_a_refusal(self):
        r = self.run_cli('sign', '--guid', GUID, '--in', str(self.dir / 'nope'), '--out', str(self.dir / 'out'))
        self.assertEqual(r.returncode, 1)
        self.only_the_input_is_left()


class BaselinesStayUnsigned(unittest.TestCase):
    """Nothing in this slice signs a song list the app writes."""

    def test_the_six_baseline_song_lists_are_as_they_were(self):
        for name in DEVICES:
            with self.subTest(ipod=name):
                folder = FIXTURES / 'devices' / name
                packed = folder / 'iTunesDB.gz'
                packed_before = sha256(packed.read_bytes())
                expected = json.loads((folder / 'expected.json').read_text())
                db = gzip.decompress(packed.read_bytes())
                self.assertEqual(sha256(db), expected['fixtureSha256'])
                self.assertFalse(expected['signed'])
                self.assertEqual(struct.unpack_from('<H', db, 0x30)[0], 0, 'scheme')
                self.assertEqual(db[0x58:0x6C], bytes(20), 'hash')
                self.assertFalse(h58.is_signed_for(db, GUID))

                # Signing works on a copy: the list in hand and the file on disk stay as they were.
                signed = h58.sign(db, GUID)
                self.assertEqual(sha256(db), expected['fixtureSha256'])
                self.assertNotEqual(sha256(signed), expected['fixtureSha256'])
                self.assertEqual(signed[:0x30] + signed[0x32:0x58] + signed[0x6C:], db[:0x30] + db[0x32:0x58] + db[0x6C:])
                self.assertTrue(h58.is_signed_for(signed, GUID))
                self.assertEqual(sha256(packed.read_bytes()), packed_before)
                self.assertEqual(json.loads((folder / 'expected.json').read_text()), expected)

    def test_nothing_else_in_core_uses_the_signer(self):
        # This slice wires nothing in. The slice that does removes this test on purpose.
        users = [p.name for p in sorted(CORE.glob('*.py')) + sorted((CORE / 'tools').glob('*.py'))
                 if p.name != 'ipod_hash58.py' and 'ipod_hash58' in p.read_text(errors='replace')]
        self.assertEqual(users, [])


if __name__ == '__main__':
    unittest.main(verbosity=1)
