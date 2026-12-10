import struct
import json
import sys
import os
import random
import time
import plistlib
import hashlib
import unicodedata

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ipod_artwork  # noqa: E402  (core/ipod_artwork.py)
import ipod_signed_db  # noqa: E402  (core/ipod_signed_db.py)

MAC_EPOCH_OFFSET = 2082844800  # seconds between 1904-01-01 and 1970-01-01

_legacy_lib = os.path.expanduser("~/Music2/JakeTunesLibrary")
_default_lib = os.path.expanduser("~/Music/JakeTunesLibrary")
_lib_root = _legacy_lib if os.path.isdir(_legacy_lib) else _default_lib
IPOD_PATH = os.path.join(_lib_root, "iPod_Control/iTunes/iTunesDB")
# iTunes XML is optional — used for enrichment only. Auto-discover from common locations.
_xml_candidates = [
    os.path.expanduser("~/Music/iTunes/iTunes Music Library.xml"),
    os.path.expanduser("~/Music/iTunes/iTunes Library.xml"),
]
# Also check Desktop for any exported XML. macOS sandboxes the Desktop
# for apps without explicit permission, so listdir can raise
# PermissionError (Errno 1, "Operation not permitted") — when that
# happens, skip Desktop discovery silently. Without this guard, the
# error escaped on `import db_reader` and the script died with exit
# code 1 before it could read stdin, which crashed the Electron main
# process with an EPIPE on the stdin write.
_desktop = os.path.expanduser("~/Desktop")
if os.path.isdir(_desktop):
    try:
        for f in os.listdir(_desktop):
            if f.endswith('.xml') and 'library' in f.lower():
                _xml_candidates.insert(0, os.path.join(_desktop, f))
    except (PermissionError, OSError):
        pass  # Desktop access denied by macOS sandboxing — skip
ITUNES_XML_PATH = next((p for p in _xml_candidates if os.path.exists(p)), _xml_candidates[0] if _xml_candidates else '')

def read_utf16(data, offset, length):
    try:
        return data[offset:offset+length].decode('utf-16-le', errors='replace').rstrip('\x00')
    except:
        return ''

def parse_tracks(db_path=IPOD_PATH):
    with open(db_path, "rb") as f:
        data = f.read()

    tracks = []
    pos = data.find(b'mhit')
    track_id = 0

    while pos != -1 and pos < len(data) - 4:
        if data[pos:pos+4] != b'mhit':
            break
        header_len = struct.unpack_from('<I', data, pos+4)[0]
        total_len  = struct.unpack_from('<I', data, pos+8)[0]

        # Extract duration (milliseconds) at offset 0x28 in mhit header
        duration_ms = 0
        if header_len >= 44:
            duration_ms = struct.unpack_from('<I', data, pos + 0x28)[0]

        # Try to extract year from mhit header (offset 0x34 = 52)
        year = ''
        if header_len >= 56:
            raw_year = struct.unpack_from('<I', data, pos + 0x34)[0]
            if 1900 <= raw_year <= 2030:
                year = raw_year

        # Track number and count (offsets 0x2C, 0x30)
        track_num = 0
        track_count = 0
        if header_len >= 52:
            raw_tn = struct.unpack_from('<I', data, pos + 0x2C)[0]
            raw_tc = struct.unpack_from('<I', data, pos + 0x30)[0]
            if 0 < raw_tn <= 9999:
                track_num = raw_tn
            if 0 < raw_tc <= 9999:
                track_count = raw_tc

        # Disc number and count.
        #
        # ⚠️ 2026-04-26 investigation (see docs/postmortems/) found that
        # 0x64 is NOT disc_num — the iPod firmware treats it as a
        # mediaKind classifier where value 2/3/4 silently drops the
        # track from "Music > Songs". Build_mhit_record now writes
        # 0x64 = 1 unconditionally; reading anything from 0x64 here
        # would just echo back 1 for every track and mislead the UI.
        #
        # The correct offset for iPod-side disc info is unknown. Until
        # we identify it, return 0 so the UI shows "no disc info" rather
        # than fake "Disc 1 of N" data. Disc info on freshly imported
        # tracks still flows from music-metadata file tags into
        # library.json on import; what we lose is round-tripping disc
        # info through the iPod's iTunesDB.
        disc_num = 0
        disc_count = 0

        # iPod internal unique track ID (offset 0x10) — used to resolve playlist references
        dbid = struct.unpack_from('<I', data, pos + 0x10)[0] if header_len >= 20 else 0

        # Date added (offset 0x20, Mac classic epoch: seconds since 1904-01-01).
        # Extract it natively so we don't depend on a matching entry existing
        # in whatever iTunes XML happens to be on the Desktop.
        date_added = ''
        if header_len >= 36:
            raw_mac = struct.unpack_from('<I', data, pos + 0x20)[0]
            if 2_000_000_000 < raw_mac < 4_000_000_000:
                unix_ts = raw_mac - MAC_EPOCH_OFFSET
                date_added = time.strftime('%Y-%m-%d', time.localtime(unix_ts))

        track_info = {
            'id': track_id, 'dbid': dbid, 'year': year, 'duration': duration_ms,
            'trackNumber': track_num, 'trackCount': track_count,
            'discNumber': disc_num, 'discCount': disc_count,
            'playCount': 0, 'dateAdded': date_added, 'fileSize': 0, 'rating': 0,
        }
        child_pos = pos + header_len
        end_pos = pos + total_len

        while child_pos < end_pos - 4:
            if data[child_pos:child_pos+4] == b'mhod':
                mhod_total = struct.unpack_from('<I', data, child_pos+4)[0]
                str_type   = struct.unpack_from('<I', data, child_pos+12)[0]
                str_len    = struct.unpack_from('<I', data, child_pos+28)[0]
                if str_len > 0 and child_pos+40+str_len <= len(data):
                    str_val = read_utf16(data, child_pos+40, str_len)
                    type_map = {1:'title', 2:'path', 3:'album', 4:'artist', 5:'genre', 32:'albumArtist'}
                    if str_type in type_map and str_val:
                        track_info[type_map[str_type]] = str_val
                child_pos += mhod_total
            else:
                child_pos += 1

        if 'title' in track_info:
            tracks.append(track_info)
            track_id += 1

        next_pos = data.find(b'mhit', pos + total_len)
        pos = next_pos if next_pos != -1 else len(data)

    return tracks

def parse_master_name(db_path=IPOD_PATH):
    """The master playlist's title — the name the iPod shows for itself. '' if none."""
    with open(db_path, "rb") as f:
        data = f.read()
    hlen = struct.unpack_from('<I', data, 4)[0]
    children = struct.unpack_from('<I', data, 20)[0]
    pos = hlen
    for _ in range(children):
        if pos + 16 > len(data) or data[pos:pos+4] != b'mhsd':
            break
        total = struct.unpack_from('<I', data, pos + 8)[0]
        typ = struct.unpack_from('<I', data, pos + 12)[0]
        if typ == 2:
            lp = pos + struct.unpack_from('<I', data, pos + 4)[0]
            if data[lp:lp+4] != b'mhlp':
                return ''
            count = struct.unpack_from('<I', data, lp + 8)[0]
            yp = lp + struct.unpack_from('<I', data, lp + 4)[0]
            for _ in range(count):
                if data[yp:yp+4] != b'mhyp':
                    return ''
                yh = struct.unpack_from('<I', data, yp + 4)[0]
                yt = struct.unpack_from('<I', data, yp + 8)[0]
                if struct.unpack_from('<I', data, yp + 0x14)[0] == 1:
                    nm = struct.unpack_from('<I', data, yp + 0x0C)[0]
                    cp = yp + yh
                    for _ in range(nm):
                        if data[cp:cp+4] != b'mhod':
                            break
                        mt = struct.unpack_from('<I', data, cp + 8)[0]
                        if struct.unpack_from('<I', data, cp + 12)[0] == 1:
                            sl = struct.unpack_from('<I', data, cp + 0x1C)[0]
                            return read_utf16(data, cp + 0x28, sl)
                        cp += mt
                    return ''
                yp += yt
            return ''
        pos += total
    return ''


def parse_playlists(db_path=IPOD_PATH, tracks=None):
    """Parse playlists from the iPod iTunesDB (mhlp → mhyp → mhip)."""
    with open(db_path, "rb") as f:
        data = f.read()

    # Build dbid → sequential id mapping
    dbid_to_id = {}
    if tracks:
        for t in tracks:
            dbid_to_id[t.get('dbid', 0)] = t['id']

    # Find the playlist dataset (mhsd type 2)
    playlists = []
    pos = 0
    mhlp_pos = None
    while pos < len(data) - 12:
        idx = data.find(b'mhsd', pos)
        if idx == -1:
            break
        mhsd_header_len = struct.unpack_from('<I', data, idx + 4)[0]
        mhsd_total_len = struct.unpack_from('<I', data, idx + 8)[0]
        mhsd_type = struct.unpack_from('<I', data, idx + 12)[0]
        if mhsd_type == 2:  # playlist dataset
            mhlp_pos = idx + mhsd_header_len
            break
        pos = idx + mhsd_total_len

    if mhlp_pos is None or data[mhlp_pos:mhlp_pos+4] != b'mhlp':
        print("No playlist data found in iTunesDB", file=sys.stderr)
        return []

    mhlp_header_len = struct.unpack_from('<I', data, mhlp_pos + 4)[0]
    playlist_count = struct.unpack_from('<I', data, mhlp_pos + 8)[0]
    print(f"Found {playlist_count} playlists in iTunesDB", file=sys.stderr)

    yp_pos = mhlp_pos + mhlp_header_len

    for _ in range(playlist_count):
        if yp_pos >= len(data) - 4 or data[yp_pos:yp_pos+4] != b'mhyp':
            break

        yp_header_len = struct.unpack_from('<I', data, yp_pos + 4)[0]
        yp_total_len = struct.unpack_from('<I', data, yp_pos + 8)[0]
        mhod_count = struct.unpack_from('<I', data, yp_pos + 0x0C)[0]
        item_count = struct.unpack_from('<I', data, yp_pos + 0x10)[0]
        is_master = struct.unpack_from('<I', data, yp_pos + 0x14)[0]

        if is_master == 1:
            # Skip the master (all-tracks) playlist
            yp_pos += yp_total_len
            continue

        next_yp = yp_pos + yp_total_len  # Save next position before parsing children

        # Parse mhod children to find playlist name
        playlist_name = ''
        child_pos = yp_pos + yp_header_len
        yp_end = yp_pos + yp_total_len
        mhods_parsed = 0

        while child_pos < yp_end - 4 and mhods_parsed < mhod_count:
            if data[child_pos:child_pos+4] == b'mhod':
                mhod_total = struct.unpack_from('<I', data, child_pos + 8)[0]
                str_type = struct.unpack_from('<I', data, child_pos + 12)[0]
                if str_type == 1 and not playlist_name:
                    str_len = struct.unpack_from('<I', data, child_pos + 0x1C)[0]
                    if str_len > 0 and child_pos + 0x28 + str_len <= len(data):
                        playlist_name = read_utf16(data, child_pos + 0x28, str_len)
                child_pos += mhod_total
                mhods_parsed += 1
            else:
                break

        # Parse mhip children to get track references
        track_ids = []
        for _ in range(item_count):
            if child_pos >= yp_end - 4 or data[child_pos:child_pos+4] != b'mhip':
                break
            ip_total = struct.unpack_from('<I', data, child_pos + 8)[0]
            ref_dbid = struct.unpack_from('<I', data, child_pos + 0x18)[0]
            if ref_dbid in dbid_to_id:
                track_ids.append(dbid_to_id[ref_dbid])
            child_pos += ip_total

        if playlist_name and track_ids:
            playlists.append({
                'name': playlist_name,
                'trackIds': track_ids,
            })
            print(f"  Playlist: {playlist_name} ({len(track_ids)} tracks)", file=sys.stderr)

        yp_pos = next_yp

    return playlists


def load_itunes_xml(xml_path=ITUNES_XML_PATH):
    """Parse iTunes Library XML and build a lookup dict keyed by (title_lower, artist_lower)."""
    lookup = {}
    try:
        with open(xml_path, 'rb') as f:
            plist = plistlib.load(f)
        xml_tracks = plist.get('Tracks', {})
        for track_data in xml_tracks.values():
            name = (track_data.get('Name') or '').strip()
            artist = (track_data.get('Artist') or '').strip()
            if not name:
                continue
            key = (name.lower(), artist.lower())
            info = {}
            if 'Year' in track_data:
                y = track_data['Year']
                if isinstance(y, int) and 1900 <= y <= 2030:
                    info['year'] = y
            if 'Date Added' in track_data:
                da = track_data['Date Added']
                info['dateAdded'] = da.strftime('%Y-%m-%d') if hasattr(da, 'strftime') else str(da)
            if 'Play Count' in track_data:
                info['playCount'] = track_data['Play Count']
            if 'Track Number' in track_data:
                info['trackNumber'] = track_data['Track Number']
            if 'Track Count' in track_data:
                info['trackCount'] = track_data['Track Count']
            if 'Disc Number' in track_data:
                info['discNumber'] = track_data['Disc Number']
            if 'Disc Count' in track_data:
                info['discCount'] = track_data['Disc Count']
            if 'Size' in track_data:
                info['fileSize'] = track_data['Size']
            if 'Rating' in track_data:
                # iTunes stores rating as 0-100 (0, 20, 40, 60, 80, 100)
                raw = track_data['Rating']
                info['rating'] = max(0, min(5, round(raw / 20)))
            if 'Album Artist' in track_data:
                aa = (track_data['Album Artist'] or '').strip()
                if aa:
                    info['albumArtist'] = aa
            if info:
                lookup[key] = info
    except Exception as e:
        print(f"Warning: could not parse iTunes XML: {e}", file=sys.stderr)
    return lookup


def enrich_tracks(tracks, xml_path=ITUNES_XML_PATH):
    """Merge Year, Date Added, Play Count from iTunes XML into parsed tracks."""
    lookup = load_itunes_xml(xml_path)
    if not lookup:
        return tracks
    matched = 0
    for t in tracks:
        title = (t.get('title') or '').strip().lower()
        artist = (t.get('artist') or '').strip().lower()
        key = (title, artist)
        if key in lookup:
            info = lookup[key]
            if 'year' in info and not t.get('year'):
                t['year'] = info['year']
            if 'dateAdded' in info:
                t['dateAdded'] = info['dateAdded']
            if 'playCount' in info:
                t['playCount'] = info['playCount']
            if 'trackNumber' in info:
                t['trackNumber'] = info['trackNumber']
            if 'trackCount' in info:
                t['trackCount'] = info['trackCount']
            if 'discNumber' in info:
                t['discNumber'] = info['discNumber']
            if 'discCount' in info:
                t['discCount'] = info['discCount']
            if 'rating' in info:
                t['rating'] = info['rating']
            matched += 1
    print(f"Enriched {matched}/{len(tracks)} tracks from iTunes XML", file=sys.stderr)
    return tracks


IPOD_MOUNT = _lib_root

def add_file_sizes(tracks):
    """READ path only — stats the library mirror (IPOD_MOUNT), not a USB iPod.

    ⚠️ TWIN: src/main/ipod-reconcile.ts fileSizeForItunesDb + write_itunesdb
    restat from --write output_path. This function is not on the sync write
    path. Using it for writes would stamp Music2 sizes; the Mini needs the
    file on the card.
    """
    sized = 0
    for t in tracks:
        path = t.get('path', '')
        if path:
            fs_path = IPOD_MOUNT + path.replace(':', '/')
            try:
                t['fileSize'] = os.path.getsize(fs_path)
                sized += 1
            except OSError:
                pass
    print(f"Got file sizes for {sized}/{len(tracks)} tracks", file=sys.stderr)
    return tracks


# ── iTunesDB Writer ──

# Typographic characters that iTunes/macOS routinely put in tags but which this
# iPod mini's 2005 firmware will not accept — a track carrying one is silently
# dropped from Music > Songs at index-build time.
#
# ⚠️ FOUND EMPIRICALLY 2026-07-25. A 250-track sync landed 247. Exactly three
# tracks in the set contained a character above U+2000 — Drake "B’s On The
# Table", Beastie Boys "Something’s Got To Give", Turnstile "SEEIN’ STARS" —
# all three carrying U+2019 (curly apostrophe). Three anomalies, three missing
# songs. Everything else in the set was plain ASCII and landed.
#
# 2026-08-15: Activity 500 → Songs 497. Same class (firmware skipped 3
# rows). One of those shapes was Hebrew tags folded to whitespace
# ('  ' / '') because anything >U+00FF was dropped. A title the device
# can carry in UTF-16 is better than a blank mhod it may skip — if the
# map would leave only whitespace, keep the original.
#
# We fold to the obvious ASCII equivalent ONLY in the bytes written to the
# iPod's database. library.json keeps the real characters, so titles are
# unchanged everywhere else in JakeTunes — this is a device-compatibility
# transform at the boundary, not a metadata edit.
IPOD_CHAR_FOLD = {
    '‘': "'", '’': "'",            # curly single quotes
    '‚': "'", '‛': "'",
    '“': '"', '”': '"',            # curly double quotes
    '„': '"', '‟': '"',
    '–': '-', '—': '-', '‒': '-', '―': '-',   # dashes
    '‐': '-', '‑': '-',
    '…': '...',                         # ellipsis
    ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ',   # odd spaces
    '™': 'TM', '®': '(R)', '©': '(C)',
    '′': "'", '″': '"',            # prime marks
    '´': "'", '`': "'",            # accents used as quotes
}


def _fold_wide_char(c):
    """One character above U+00FF, for the iPod's catalog.

    Letters, marks and digits of every script other than Latin are KEPT
    (2026-11-19, Jake: Hebrew "needs to appear"): the firmware lists a title
    it can carry in UTF-16, and the mini shows Hebrew. Folding them dropped
    them from any name that also had a Latin letter, a digit or a bracket in
    it ("זקני צפת 2" became "  2", "Haze'evot הזאבות" lost its Hebrew,
    "Σtella" became "tella"). Latin beyond Latin-1 (Ō, ā), modifier letters
    (ᴹᴰ), combining accents and symbols/punctuation still fold through NFKD
    to Latin-1, the shapes that cost songs on 2026-07-25 and 2026-08-15.
    """
    cat = unicodedata.category(c)
    name = unicodedata.name(c, '')
    keep = cat[0] in 'LMN' and cat != 'Lm' and 'LATIN' not in name and not name.startswith('COMBINING')
    if keep:
        return c
    dec = unicodedata.normalize('NFKD', c)
    return ''.join(x for x in dec if ord(x) <= 0xFF and not unicodedata.combining(x))


def fold_for_ipod(text):
    """Fold characters the iPod firmware rejects down to safe ASCII.

    Curly quotes / dashes / ellipsis become ASCII (Mini 1.4.1 Songs-skips
    U+2019). Latin-1 stays. Above U+00FF: other scripts' letters stay as
    they are (Hebrew, Greek, Cyrillic, CJK), Latin and symbols fold via
    NFKD (_fold_wide_char). If the result would be whitespace but the
    original was not, keep the original UTF-16.

    ⚠️ TWIN: src/main/ipod-reconcile.ts foldForIpod
    """
    s = str(text or '')
    if not s:
        return ''
    out = ''.join(IPOD_CHAR_FOLD.get(c, c) for c in s)
    if any(ord(c) > 0xFF for c in out):
        out = ''.join(c if ord(c) <= 0xFF else _fold_wide_char(c) for c in out)
    if not out.strip() and s.strip():
        return s
    return out


def build_string_mhod(str_type, text):
    """Build a UTF-16 string mhod record."""
    if not text:
        text = ''
    # Type 2 is the FILE PATH — never fold it, the bytes must match the real
    # on-disk name exactly or the track becomes unplayable.
    text = str(text) if str_type == 2 else fold_for_ipod(text)
    str_bytes = str(text).encode('utf-16-le')
    total = 40 + len(str_bytes)
    rec = bytearray(total)
    struct.pack_into('<4s', rec, 0, b'mhod')
    struct.pack_into('<I', rec, 4, 24)          # header_len
    struct.pack_into('<I', rec, 8, total)       # total_len
    struct.pack_into('<I', rec, 12, str_type)   # type
    struct.pack_into('<I', rec, 24, 1)          # position
    struct.pack_into('<I', rec, 28, len(str_bytes))  # string byte length
    struct.pack_into('<I', rec, 32, 1)          # encoding = UTF-16-LE
    rec[40:] = str_bytes
    return bytes(rec)


def build_order_mhod(position=0):
    """Build a type-100 ordering mhod (44 bytes, used inside mhip).

    2026-07-24: the ordinal was NEVER WRITTEN — this emitted 44 bytes with the
    position field left zero, so every item in every playlist reported position
    0 (the master library list had N songs all claiming one slot). libgpod's
    write_playlist_mhips does `mhod.data.track_pos = i` with i counting from 0;
    the field sits at offset 0x18 of the mhod. This is the ONLY change applied
    on top of the known baseline — everything else in this file is the
    empirically-validated configuration this device actually wants.
    """
    rec = bytearray(44)
    struct.pack_into('<4s', rec, 0, b'mhod')
    struct.pack_into('<I', rec, 4, 24)
    struct.pack_into('<I', rec, 8, 44)
    struct.pack_into('<I', rec, 12, 100)
    struct.pack_into('<I', rec, 0x18, position)
    return bytes(rec)


def build_mhip(dbid, position, timestamp_mac=None):
    """Build an mhip record (76-byte header + 44-byte type-100 mhod)."""
    if timestamp_mac is None:
        timestamp_mac = int(time.time()) + MAC_EPOCH_OFFSET
    hdr = bytearray(76)
    struct.pack_into('<4s', hdr, 0, b'mhip')
    struct.pack_into('<I', hdr, 4, 76)
    struct.pack_into('<I', hdr, 8, 120)     # total = 76 + 44
    struct.pack_into('<I', hdr, 0x0C, 1)    # mhod_count
    struct.pack_into('<I', hdr, 0x14, position)
    struct.pack_into('<I', hdr, 0x18, dbid)
    struct.pack_into('<I', hdr, 0x1C, timestamp_mac)  # date added to playlist
    return bytes(hdr) + build_order_mhod(position)


def _safe_int(val, default=0):
    """Safely convert a value to int, returning default on failure."""
    try:
        return int(val) if val else default
    except (ValueError, TypeError):
        return default


def sample_rate_for_itunesdb(hz):
    """mhit 0x3C Hz. Never 0 — Mini 1.4.1 Songs-aborts on a zero rate.

    ⚠️ TWIN: src/main/ipod-reconcile.ts sampleRateForItunesDb
    """
    n = _safe_int(hz, 0)
    return n if 8000 <= n <= 192000 else 44100


# Filetype markers in mhit header (offset 0x18) — ASCII codec identifiers.
# Never default unknown extensions to MP3 — 2026-08-15: three ALAC files
# named .0i4zLU / .fQMz7S / .KtCGDs were stamped 'MP3 ' and Mini Songs
# skipped them (500 catalog → 497). Never stamp FLAC either; the Mini
# cannot index it. Caller transcodes FLAC → ipod-safe ALAC .m4a.
#
# ⚠️ TWIN: src/main/ipod-reconcile.ts ipodPlayableDestPath / ipodFirmwareWillList
CODEC_MARKERS = {
    'm4a': b'M4A ', 'aac': b'M4A ', 'alac': b'M4A ', 'mp4': b'M4A ',
    'mp3': b'MP3 ',
    'wav': b'WAV ', 'wave': b'WAV ',
    'aif': b'AIFF', 'aiff': b'AIFF',
}

_FILETYPE_MHOD = {
    b'M4A ': 'AAC audio file',
    b'MP3 ': 'MPEG audio file',
    b'WAV ': 'WAV audio file',
    b'AIFF': 'AIFF audio file',
}


def codec_marker_for_track(track, ext=None):
    """mhit 0x18 marker. Unknown ext / FLAC / FAT temps → M4A, never MP3.

    ⚠️ TWIN: src/main/ipod-reconcile.ts ipodPlayableDestPath (dest is .m4a
    for garbage names); Mini 1.4.1 skips ALAC bytes stamped as MP3.
    """
    if ext is None:
        path = str(track.get('path') or '')
        ext = path.rsplit('.', 1)[-1].lower() if '.' in path else ''
    ext = (ext or '').lower().lstrip('.')
    if ext in CODEC_MARKERS:
        return CODEC_MARKERS[ext]
    codec = str(track.get('codec') or '').lower()
    if 'mp3' in codec or codec in ('mpeg', 'mpga'):
        return b'MP3 '
    if 'wav' in codec:
        return b'WAV '
    if 'aiff' in codec or codec == 'aif':
        return b'AIFF'
    return b'M4A '

# mhod types that we rebuild from JakeTunes metadata (may have changed).
# Type 32 is album artist — included so we can restore it instead of
# preserving whatever stale value was embedded in the existing mhod pool.
REBUILT_MHOD_TYPES = {1, 2, 3, 4, 5, 6, 22, 32}


def build_mhit_record(track, dbid, template_header, extra_mhods=None, is_new=False):
    """Build an mhit record.
    template_header: either the track's own header (existing track) or a generic template (new track).
    extra_mhods:     raw bytes of mhod types NOT in REBUILT_MHOD_TYPES, to preserve from existing DB.
    is_new:          True if this track is not in the existing DB (needs codec/timestamp init).

    ⚠️ TWIN: This function carries load-bearing offsets that the iPod
    firmware uses as silent track-filter / dedupe inputs. All have caused
    user-visible "Music > Songs" undercounts before:
      • 0x64  — mediaKind classifier (must be 1 on THIS device; see the
                pack_into at 0x64 below). Postmortem:
                docs/postmortems/2026-04-26-ipod-songcount-counter.md
                Do NOT set this to 0 on libgpod's authority — 12f0370
                recorded a live 250→118 regression from that change.
      • 0x6C / 0x94 — 64-bit persistent dbid (must be UNIQUE per track).
                Diagnosis: 2026-04-26 — every track inherited the first
                mhit's persistent ID via template_header; firmware
                browse-cache deduped ~140 tracks. Do NOT also pack an
                8-byte value at 0x70 (overlaps 0x6C+4 and corrupts this
                pair); 12f0370 recorded a 250→118 regression from
                switching to the libgpod-only 0x70/0xA8 pair.
      • 0xD0  — mediatype (1 = audio/music). Pack on EVERY mhit, not
                only is_new — 2026-08-15: 4 activity tracks inherited
                0 from a template and shipped mediatype=0 / sampleRate=0.
      • 0x3C  — sample rate (Hz << 16). Same as 0xD0: always pack;
                never leave 0. ⚠️ TWIN: sampleRateForItunesDb /
                mediaTypeForItunesDb in src/main/ipod-reconcile.ts.
      • 0x18  — codec marker. Pack on EVERY mhit from the path/codec,
                never default unknown ext to MP3, never stamp FLAC.
                2026-08-15: 500 → 497 from three ALAC files with FAT
                temp extensions inherited/stamped 'MP3 '.
    If you find a NEW field that turns out to be a silent firmware
    filter, add it to this list so the next editor knows to check it.
    """
    hdr = bytearray(template_header)

    struct.pack_into('<I', hdr, 0x10, dbid)
    struct.pack_into('<I', hdr, 0x14, 1)  # visible

    # Persistent 64-bit dbid at the empirical pair (0x6C / 0x94).
    #
    # NOT the same as the 32-bit unique_id at 0x10. The iPod firmware's
    # browse cache de-duplicates by this 64-bit value when building
    # internal indexes (Songs view, Artist > Album drill-downs). Pre-fix,
    # build_mhit_record copied the template's bytes wholesale and never
    # overwrote 0x6C/0x94, so every newly-built mhit inherited the FIRST
    # existing mhit's persistent ID. The hardware then collapsed near-
    # duplicates and "Music > Songs" undercounted by ~140.
    #
    # ⚠️ Do NOT also pack an 8-byte value at 0x70 — it OVERLAPS 0x6C+4..0x6C+7
    # and corrupts the empirical id (libgpod's layout puts a 4-byte bookmark
    # at 0x6C and the 8-byte dbid at 0x70; this device wants the empirical
    # 8-byte pair at 0x6C/0x94 — 12f0370 recorded a 250→118 regression from
    # switching to the libgpod-only pair). Mirror at 0xA8 when the header is
    # long enough; that slot does not overlap.
    #
    # Derive deterministically from (audioFingerprint | path) so re-syncs are
    # idempotent. High bit set to match iTunes' convention (MSB=1).
    pdbid_seed = (str(track.get('audioFingerprint') or '') + '|' +
                  str(track.get('path') or '')).encode('utf-8')
    pdbid = int.from_bytes(hashlib.sha1(pdbid_seed).digest()[:8], 'little')
    pdbid |= 0x8000000000000000
    if len(hdr) < 0xD4:
        hdr.extend(b'\x00' * (0xD4 - len(hdr)))
        struct.pack_into('<I', hdr, 4, len(hdr))
    struct.pack_into('<Q', hdr, 0x6C, pdbid)
    struct.pack_into('<Q', hdr, 0x94, pdbid)
    struct.pack_into('<Q', hdr, 0xA8, pdbid)

    # File size — only overwrite if we have a value (don't zero-out existing header data)
    fs = _safe_int(track.get('fileSize', 0))
    if fs > 0 or is_new:
        struct.pack_into('<I', hdr, 0x24, fs)
    # Duration (ms) — same guard
    dur = _safe_int(track.get('duration', 0))
    if dur > 0 or is_new:
        struct.pack_into('<I', hdr, 0x28, dur)
    # Track number / count
    tn = _safe_int(track.get('trackNumber', 0))
    tc = _safe_int(track.get('trackCount', 0))
    struct.pack_into('<I', hdr, 0x2C, tn if tn > 0 else 0)
    struct.pack_into('<I', hdr, 0x30, tc if tc > 0 else 0)
    # Year
    y = _safe_int(track.get('year', 0))
    struct.pack_into('<I', hdr, 0x34, y if 1900 <= y <= 2030 else 0)
    # Play count
    struct.pack_into('<I', hdr, 0x50, _safe_int(track.get('playCount', 0)))
    # Force 0x64 = 1 (the iPod firmware's "music" mediaKind value).
    #
    # ⚠️ Previous versions of this code wrote `discNumber` to 0x64 and
    # `discCount` to 0x68, treating them as disc fields. The 2026-04-26
    # investigation (see docs/postmortems/2026-04-26-ipod-songcount-counter.md)
    # proved this is the WRONG offset: the iPod Classic firmware reads
    # 0x64 as a mediaKind-like classifier and silently drops tracks
    # whose 0x64 != 1 from "Music > Songs". For a single-disc library
    # the bug is invisible (every track gets discNumber=1, which by
    # coincidence equals the "music" sentinel). For multi-disc albums
    # the disc-2/3/4 tracks get classified as audiobook/podcast/etc.
    # and silently filtered. The user's library lost 150 of 4546 tracks
    # through this path.
    #
    # Setting 0x64 = 1 unconditionally restores all tracks to "music"
    # and is the immediate fix. Disc number/total info is preserved
    # in JakeTunes' library.json (and the renderer's Track interface)
    # so playlists and Get Info still know which disc a track is on;
    # only the iPod's per-track "Disc 1 of N" display is sacrificed
    # until we identify the correct iTunesDB offset for disc info.
    #
    # 0x68 is left untouched here — for new tracks it gets overwritten
    # to a Mac timestamp a few lines below (also probably wrong, but
    # not part of the filter we just diagnosed). A separate brief is
    # warranted to find the actual disc-info offsets and restore that
    # display.
    #
    # Do NOT "correct" 0x64 back to 0 on libgpod's authority — 12f0370
    # recorded a live regression (250→118) from that change on this device.
    struct.pack_into('<I', hdr, 0x64, 1)

    # Filetype marker: pack on EVERY mhit. A reused template can carry
    # 'MP3 ' over an ALAC .m4a (or a FAT temp name), and Mini 1.4.1
    # Songs-skips the mismatch. Timestamps stay is_new-only.
    # Audio facts the firmware filters on (sample rate, mediatype) are
    # packed for EVERY track below — Mini 1.4.1 Songs-aborts on 0.
    path = str(track.get('path', ''))
    ext = path.rsplit('.', 1)[-1].lower() if '.' in path else ''
    marker = codec_marker_for_track(track, ext)
    struct.pack_into('<4s', hdr, 0x18, marker)
    if marker == b'MP3 ':
        struct.pack_into('<I', hdr, 0x1C, 0x100)
    else:
        struct.pack_into('<I', hdr, 0x1C, 0)
    if is_new:
        # Set timestamps (Mac classic epoch: seconds since 1904-01-01)
        now_mac = int(time.time()) + MAC_EPOCH_OFFSET
        struct.pack_into('<I', hdr, 0x20, now_mac)   # date created
        struct.pack_into('<I', hdr, 0x58, now_mac)   # date modified
        struct.pack_into('<I', hdr, 0x68, now_mac)   # date added

    # Bitrate (kbps) at 0x38; sample rate as (Hz << 16) at 0x3C; mediatype 0xD0.
    # ⚠️ TWIN: sampleRateForItunesDb / mediaTypeForItunesDb in ipod-reconcile.ts
    # Brief 265 Part 3: the sync engines lay the FILE ON THE iPOD's own sampleRate,
    # bitRate and duration over each row before --write (src/main/ipod-file-stamps.ts
    # stampRowFromFile), so these pack the converted file's facts, not the master's.
    # This writer packs what it is given; keep it that way.
    sr = sample_rate_for_itunesdb(track.get('sampleRate', 0))
    br = _safe_int(track.get('bitRate', 0)) or _safe_int(track.get('bitrate', 0))
    if br <= 0 and fs > 0 and dur > 0:
        br = max(1, int(fs * 8 / (dur / 1000.0) / 1000))  # rough kbps from size
    if br > 0:
        struct.pack_into('<I', hdr, 0x38, br)
    struct.pack_into('<I', hdr, 0x3C, (sr << 16) & 0xFFFFFFFF)
    if len(hdr) >= 0xD4:
        struct.pack_into('<I', hdr, 0xD0, 1)

    # Build standard mhod children: title(1), path(2), album(3), artist(4), genre(5), filetype(6), sort-artist(22)
    ft = _FILETYPE_MHOD.get(marker, 'AAC audio file')

    mhods = bytearray()
    mhods += build_string_mhod(1, track.get('title', ''))
    mhods += build_string_mhod(4, track.get('artist', ''))
    mhods += build_string_mhod(22, ipod_artist_sort_label(
        track.get('artist', ''), track.get('sortArtist')))
    mhods += build_string_mhod(3, track.get('album', ''))
    mhods += build_string_mhod(5, track.get('genre', ''))
    mhods += build_string_mhod(6, ft)
    mhods += build_string_mhod(2, path)
    mhod_count = 7

    # Album artist (mhod type 32). ALWAYS emitted (2026-07-21): Jake's
    # 5.5g firmware requires the full mhod complement — the 72 tracks
    # whose albumArtist was empty (and therefore had no mhod32) were
    # silently dropped from Music > Songs at index-build time. Fall back
    # to the artist, same value mhod22 carries.
    album_artist = str(track.get('albumArtist', '') or '').strip() or str(track.get('artist', '') or '')
    mhods += build_string_mhod(32, album_artist)
    mhod_count += 1

    # Append preserved extra mhods from existing DB (composer, comment, artwork refs, etc.)
    if extra_mhods:
        mhods += extra_mhods
        # Count how many extra mhods there are
        p = 0
        while p < len(extra_mhods) - 4:
            if extra_mhods[p:p+4] == b'mhod':
                mt = struct.unpack_from('<I', extra_mhods, p + 8)[0]
                mhod_count += 1
                p += mt
            else:
                break

    struct.pack_into('<I', hdr, 0x0C, mhod_count)
    struct.pack_into('<I', hdr, 8, len(hdr) + len(mhods))   # total_len
    return bytes(hdr) + bytes(mhods)


def build_sort_mhod(sort_key, sorted_indices):
    """Build a type-52 sort index mhod for the master playlist.
    sorted_indices: list of 0-based track indices in sorted order.
    """
    num = len(sorted_indices)
    header_size = 72   # 72-byte header as seen in existing iPod DBs
    total = header_size + num * 4
    rec = bytearray(total)
    struct.pack_into('<4s', rec, 0, b'mhod')
    struct.pack_into('<I', rec, 4, 24)          # header_len (standard mhod)
    struct.pack_into('<I', rec, 8, total)       # total_len
    struct.pack_into('<I', rec, 12, 52)         # type = 52
    struct.pack_into('<I', rec, 24, sort_key)   # sort key
    struct.pack_into('<I', rec, 28, num)        # entry count
    # Bytes 32-71 are zero padding
    for i, idx in enumerate(sorted_indices):
        struct.pack_into('<I', rec, 72 + i * 4, idx)
    return bytes(rec)


def ipod_artist_sort_key(name, sort_artist=None):
    """iPod Music > Artists A–Z key: case-insensitive, ignore leading The/A/An.

    ⚠️ TWIN: src/main/ipod-artist-sort.ts ipodArtistSortKey / artistSortName
    ⚠️ TWIN: src/renderer/utils/artistSort.ts artistSortName

    Activity sync used to emit mhia records in picker/score order, so the
    Mini's Artists menu was first-seen, not alphabetical. sortArtist wins
    when present. The type-52 tables use it through menu_sort_text, which
    _fold()s the result (accents: firmware discards out-of-order rows).
    """
    raw = str(sort_artist or '').strip() or str(name or '')
    s = raw.strip().lower()
    prev = None
    while s and s != prev:
        prev = s
        i = 0
        while i < len(s) and (s[i].isspace() or unicodedata.category(s[i])[0] in 'PS'):
            i += 1
        s = s[i:]
        for art in ('the ', 'a ', 'an '):
            if s.startswith(art):
                s = s[len(art):]
                break
        s = s.strip()
    return s or raw.strip().lower()


def ipod_artist_sort_label(name, sort_artist=None):
    """mhod 22 value: 'Beatles' for 'The Beatles'. Explicit sortArtist wins.

    ⚠️ TWIN: src/main/ipod-artist-sort.ts ipodArtistSortLabel
    """
    if sort_artist and str(sort_artist).strip():
        return str(sort_artist).strip()
    raw = str(name or '').strip()
    if not raw:
        return ''
    s = raw
    prev = None
    while s and s != prev:
        prev = s
        i = 0
        while i < len(s) and (s[i].isspace() or unicodedata.category(s[i])[0] in 'PS'):
            i += 1
        s = s[i:]
        low = s.lower()
        for art in ('the ', 'a ', 'an '):
            if low.startswith(art):
                s = s[len(art):]
                break
        s = s.strip()
    return s or raw


def album_tuples_for_itunesdb(tracks):
    """Unique (artist, albumArtist, album) in Music > Albums A–Z order.

    mhia is not a type-52 table, so article-strip is legal here: album
    title (sortAlbum when present; leading The/A/An per artist-sort).
    Artists menu stays A–Z via mhod 22 + type-52 key 5 — not via this
    list's first-seen artist order (that was the #47 Artists fix; Albums
    now owns mhia order).

    ⚠️ TWIN: src/main/ipod-artist-sort.ts orderAlbumsForIpodIndex
    """
    seen = set()
    rows = []
    for t in tracks:
        artist_str = (t.get('artist', '') or '').strip()
        albumartist_str = (t.get('albumArtist', '') or t.get('artist', '') or '').strip()
        album_str = (t.get('album', '') or '').strip()
        if not album_str:
            continue
        key = (albumartist_str.lower(), album_str.lower())
        if key in seen:
            continue
        seen.add(key)
        rows.append((artist_str, albumartist_str, album_str, t.get('sortAlbum')))
    rows.sort(key=lambda x: (
        ipod_artist_sort_key(x[2], x[3]),
        ipod_artist_sort_key(x[0]),
        (x[1] or '').lower(),
    ))
    return [(a, aa, al) for a, aa, al, _sa in rows]


def unique_genre_names_az(tracks):
    """Unique genre display names in Music > Genres A–Z (_fold order).

    No genre dataset is written (stale type-5 aborted index builds).
    Genres on the Mini come from type-52 key 5; this list is the
    expected first-seen / menu order for tests.

    ⚠️ TWIN: src/main/ipod-artist-sort.ts uniqueGenresAz
    """
    seen = set()
    names = []
    for t in tracks:
        g = (t.get('genre') or '').strip()
        if not g:
            continue
        k = g.casefold()
        if k in seen:
            continue
        seen.add(k)
        names.append(g)
    names.sort(key=_fold)
    return names


# Music-menu type-52 keys the Mini actually displays: 3 Songs, 4 Albums,
# 5 Artists, 7 Genres (firmware numbering — see _sort_indices). A leftover
# master playlist that only had some of the tables used to omit menus, so
# they fell back to insertion order after activity sync. Always union these
# in — extras (18/35/36) from the template stay.
REQUIRED_MUSIC_SORT_KEYS = (3, 4, 5, 7)
DEFAULT_ITUNESDB_SORT_KEYS = (3, 4, 5, 7, 18, 35, 36)


def music_menu_sort_keys(existing_sort_keys):
    """Union template type-52 keys with the four Music-menu tables."""
    keys = []
    src = list(existing_sort_keys) if existing_sort_keys else list(DEFAULT_ITUNESDB_SORT_KEYS)
    for k in REQUIRED_MUSIC_SORT_KEYS:
        if k not in keys:
            keys.append(k)
    for k in src:
        if k not in keys:
            keys.append(k)
    return keys


# Kill switch for the leading-article rule in the type-52 tables (2026-11-07).
# If this file exists, _sort_indices sorts exactly as it did before:
# 'The Strokes' under T. No build needed: `touch` it, sync again.
# ⚠️ TWIN: src/main/ipod-artist-sort.ts IPOD_SORT_KEEP_THE_FILE
IPOD_SORT_KEEP_THE_FILE = os.path.join('~', '.config', 'jaketunes', 'ipod-sort-keep-the')


def ipod_sort_keeps_the():
    """True when the kill-switch file exists (old 'The under T' tables)."""
    return os.path.exists(os.path.expanduser(IPOD_SORT_KEEP_THE_FILE))


def menu_sort_text(track, field, sort_field=None):
    """Music-menu sort string for one type-52 text component (2026-11-07).

    The explicit sort field (sortTitle / sortAlbum / sortArtist) when the
    track has one, else the display text; leading punctuation and a
    leading 'The '/'A '/'An ' dropped exactly like ipod_artist_sort_key
    (which is the desktop app's artistSortName), then _fold() for
    accents, quotes and case. 'The Strokes' sorts as 'strokes', 'The Dark
    Side of the Moon' as 'dark side of the moon', 'Tiësto' as 'tiesto'.

    ⚠️ TWIN: src/main/ipod-artist-sort.ts ipodMenuSortText
    """
    explicit = track.get(sort_field) if sort_field else None
    return _fold(ipod_artist_sort_key(track.get(field, ''), explicit))


def firmware_sort_text(track, field, sort_field=None):
    """String type-52 _fold() sees under the kill switch (old rule).
    Explicit sortTitle/sortAlbum win.

    The old rule never passed stamped sortArtist for the Artists key —
    that label strips 'The '. The current rule is menu_sort_text.
    """
    if sort_field:
        s = str(track.get(sort_field) or '').strip()
        if s:
            return s
    return str(track.get(field) or '')


def _fold(s):
    """Firmware-collation fold (2026-07-21): the iPod validates our mhod52
    sort tables against ITS collation and DISCARDS entries it sees as
    out-of-order. Python codepoint .lower() files 'Tiësto' after 'Tz' and
    'Entrañas' after 'Entz'; the firmware collates ë→e, ñ→n — those 36
    accented tracks vanished from Music > Songs. NFKD-strip combining
    marks, normalize typographic quotes/dashes, casefold. This fold does
    not strip a leading 'The '; menu_sort_text strips it before folding
    (2026-11-07 — the July "firmware keeps The" reading was taken while
    the table key numbers were rotated, see _sort_indices).
    ⚠️ TWIN: src/main/ipod-artist-sort.ts ipodFirmwareFold
    ⚠️ TWIN in spirit: any future sort-table writer must use this fold."""
    import unicodedata
    s = unicodedata.normalize('NFKD', str(s or ''))
    s = ''.join(c for c in s if not unicodedata.combining(c))
    s = s.translate({0x2018: 0x27, 0x2019: 0x27, 0x201C: 0x22, 0x201D: 0x22,
                     0x2013: 0x2D, 0x2014: 0x2D, 0x00A0: 0x20})
    return s.casefold()


def _sort_indices(tracks, sort_key):
    """Return list of track indices sorted by the given sort key.

    Every text component goes through menu_sort_text (2026-11-07, Jake:
    "artists and songs and albums starting with the word 'the' are
    categorized under 'T'. shouldnt be that way"): the explicit sort
    field when present (sortTitle / sortAlbum / sortArtist — the
    activity engine stamps sortArtist, mhod 22's 'Beatles'), else the
    display text with leading punctuation and The/A/An dropped, then
    _fold(). So 'The Strokes' sorts under S, 'The Dark Side of the Moon'
    under D, 'The End' under E — the desktop app's own order. Genre
    NAMES are not article-stripped. Accent folding stays: that part is
    proven (36 accented songs vanished from Songs before _fold, 07-21).

    Why this was 'The under T' until now: on 07-21 the surviving
    The-prefixed artists were read as proof the firmware keeps 'The'.
    But until 10-17 the key numbers were rotated (below), so that
    evidence came from tables filed under the wrong menus. Unproven
    either way; Jake's next red-iPod sync (500 songs) is the test —
    About must still say 500.

    Kill switch, no build: if ~/.config/jaketunes/ipod-sort-keep-the
    exists (IPOD_SORT_KEEP_THE_FILE), this behaves exactly as before:
    _fold() of the display text, sortTitle / sortAlbum honoured, the
    Artists key folds the display artist and ignores sortArtist. The
    TS twin (ipod-artist-sort.ts) reads the same file.

    Key numbers are the FIRMWARE's (libgpod MHOD52_SORTTYPE): 3 = title
    (Songs), 4 = album (Albums), 5 = artist (Artists), 7 = genre (Genres).
    Until 2026-10-17 this table had them rotated (3 album, 4 artist,
    5 genre, 7 title), so every Music menu walked the wrong order — proven
    on the Mini: its Artists screen read "Yeah Yeah Yeahs, Boy Harsher,
    Twin Tribes, BELLA, DJ Split", which is exactly the first-seen artist
    order of the GENRE-sorted table we had written under key 5.
    """
    if ipod_sort_keeps_the():
        def title(t):
            return _fold(firmware_sort_text(t, 'title', 'sortTitle'))

        def album(t):
            return _fold(firmware_sort_text(t, 'album', 'sortAlbum'))

        def artist(t):
            return _fold(t.get('artist', ''))
    else:
        def title(t):
            return menu_sort_text(t, 'title', 'sortTitle')

        def album(t):
            return menu_sort_text(t, 'album', 'sortAlbum')

        def artist(t):
            return menu_sort_text(t, 'artist', 'sortArtist')

    def key_fn(idx):
        t = tracks[idx]
        if sort_key == 3:  # title — Music > Songs
            return (title(t),)
        elif sort_key == 4:  # album — Music > Albums
            return (album(t),
                    int(t.get('discNumber', 0) or 0),
                    int(t.get('trackNumber', 0) or 0))
        elif sort_key == 5:  # artist — Music > Artists
            return (artist(t),
                    album(t),
                    int(t.get('discNumber', 0) or 0),
                    int(t.get('trackNumber', 0) or 0))
        elif sort_key == 7:  # genre — Music > Genres (name never article-stripped)
            return (_fold(t.get('genre', '')),
                    artist(t),
                    album(t))
        elif sort_key == 18:  # artist + album + track (secondary sort)
            return (artist(t),
                    album(t),
                    int(t.get('discNumber', 0) or 0),
                    int(t.get('trackNumber', 0) or 0))
        elif sort_key in (35, 36):  # album artist / composer sort
            return (artist(t),
                    album(t),
                    int(t.get('trackNumber', 0) or 0))
        return (idx,)  # unknown key — preserve insertion order

    indices = list(range(len(tracks)))
    indices.sort(key=key_fn)
    return indices


DEFAULT_MASTER_NAME = 'JakeTunes'


def master_playlist_name(name):
    """The iPod's own name: the master playlist's title (Settings > About).
    2026-11-07 (Jake: "i actually want to name the actual ipod punkPod"): the
    plugged-in iPod's name from its JakeTunes marker, else the old fixed name."""
    if isinstance(name, str):
        clean = ' '.join(name.split())
        if clean:
            return clean[:63]
    return DEFAULT_MASTER_NAME


def build_mhyp_record(name, dbids, is_master, template_header=None,
                       template_mhods=None, sort_mhods=None):
    """Build an mhyp playlist record with mhip items.
    For the master playlist, `name` is the iPod's own name (master_playlist_name).
    template_header:  existing 184-byte mhyp header to reuse (preserves playlist ID, flags).
    template_mhods:   tuple of (type100_bytes, type102_bytes) from existing DB.
    sort_mhods:       list of type-52 sort index mhod bytes (master playlist only).
    """
    hlen = 184
    if template_header and len(template_header) >= hlen:
        # Reuse existing header — preserves playlist ID, flags, timestamps
        hdr = bytearray(template_header[:hlen])
    else:
        hdr = bytearray(hlen)
        struct.pack_into('<4s', hdr, 0, b'mhyp')
        struct.pack_into('<I', hdr, 4, hlen)
        # Generate a unique 64-bit playlist ID
        struct.pack_into('<Q', hdr, 0x18, random.getrandbits(64))
        struct.pack_into('<I', hdr, 0x28, 1)   # visible flag
        struct.pack_into('<I', hdr, 0x2C, 1)   # sort order

    struct.pack_into('<I', hdr, 0x14, 1 if is_master else 0)
    struct.pack_into('<I', hdr, 0x10, len(dbids))

    mhods = bytearray()
    mhod_count = 0

    # Name mhod (type 1)
    if is_master:
        # Always written fresh, never the template's old title.
        mhods += build_string_mhod(1, master_playlist_name(name))
        mhod_count += 1
    elif name:
        mhods += build_string_mhod(1, name)
        mhod_count += 1

    # Column layout / sort mhods (types 100 + 102) — required by iPod firmware
    if template_mhods:
        t100, t102 = template_mhods
        if t100:
            mhods += t100
            mhod_count += 1
        if t102:
            mhods += t102
            mhod_count += 1

    # Type-52 sort index mhods (master playlist)
    if sort_mhods:
        for sm in sort_mhods:
            mhods += sm
            mhod_count += 1

    struct.pack_into('<I', hdr, 0x0C, mhod_count)

    items = bytearray()
    for i, d in enumerate(dbids):
        items += build_mhip(d, i + 1)

    total = hlen + len(mhods) + len(items)
    struct.pack_into('<I', hdr, 8, total)
    return bytes(hdr) + bytes(mhods) + bytes(items)


def restat_file_sizes(tracks, output_path, ipod_root=None):
    """Every row's fileSize from the file on the iPod itself."""
    # ⚠️ TWIN: src/main/ipod-reconcile.ts fileSizeForItunesDb
    # mhit 0x24 MUST be the file on THIS card. library.json fileSize is often
    # a stale ALAC length (Beyond Me 31MB vs 7.5MB on disk). Mini firmware
    # 1.4.1 skips or aborts Songs indexing on mismatch.
    # 2026-08-16: output_path is a LOCAL file (Mac temp). Deriving the
    # volume from output_path would restat the wrong disk and the 500-row
    # catalog would never be the file on the CF. Pass ipod_root = the mount.
    if ipod_root:
        root = os.path.abspath(ipod_root)
    else:
        root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(output_path))))
    sized = 0
    for t in tracks:
        path = t.get('path') or ''
        if not path:
            continue
        rel = path.replace(':', os.sep).lstrip('/' + os.sep)
        fs_path = os.path.join(root, rel)
        try:
            t['fileSize'] = os.path.getsize(fs_path)
            sized += 1
        except OSError:
            pass
    print(f"write_itunesdb: restated {sized}/{len(tracks)} fileSize(s) from {root}", file=sys.stderr)


def prepare_artwork(tracks, ipod_root, artwork_out, art_report, artwork_map=None,
                    artwork_family=None, artwork_cache=None):
    """Which covers this iPod gets: ({track id: cover} or None, family).
    Never raises: art never fails the music."""
    art_covers = None
    art_model = None
    if artwork_out is not None:
        try:
            remembered = {'this': artwork_family} if artwork_family else None
            found = ipod_artwork.detect_ipod(ipod_root, remembered, 'this' if remembered else None)
            art_model, why = ipod_artwork.artwork_model_for_ipod(ipod_root, remembered, 'this' if remembered else None)
            art_report['model'] = art_model
            art_report['why'] = why
            art_report['family'] = found['family']
            art_report['familyName'] = ipod_artwork.MODELS.get(found['family'] or '', {}).get('name')
            art_report['ask'] = bool(found['ask'])
            if art_model:
                # A cover per song: the --artwork-map file (song id -> cover
                # path) when given, else a row's own 'artworkPath'.
                wanted = [{'id': t['id'],
                           'artworkPath': (artwork_map or {}).get(str(t['id'])) or t.get('artworkPath')}
                          for t in tracks]
                art_covers = ipod_artwork.prepare_covers(
                    wanted, ipod_artwork.COVER_FORMATS[art_model],
                    lambda m: print(m, file=sys.stderr), cache_dir=artwork_cache)
            else:
                print(f"artwork: none for this iPod ({why})", file=sys.stderr)
        except Exception as e:  # noqa: BLE001 — art never fails the music
            art_covers = None
            art_report['error'] = f"{type(e).__name__}: {e}"
            print(f"artwork: skipped ({type(e).__name__}: {e})", file=sys.stderr)
        ipod_artwork.clear_artwork_dir(artwork_out)
    return art_covers, art_model


def write_db_file(output_path, payload):
    # Atomic write: stage to .tmp, fsync to force the bytes onto the
    # iPod's HFS+ volume (without this, macOS's delayed-write buffer
    # can leave the file invisible to a follow-up syscall), then
    # os.replace which is atomic on POSIX and a bit more permissive
    # than os.rename when an existing destination is in the way.
    #
    # Retry logic exists because USB-mounted iPods have shown a
    # specific failure mode: the .tmp file's directory entry gets
    # evicted by macOS's mds/Spotlight indexer between the close and
    # the rename ("FileNotFoundError ... .tmp -> ..."). Tighter
    # syncing + retry reliably recovers.
    temp_path = output_path + '.tmp'
    last_err = None
    for attempt in range(3):
        try:
            with open(temp_path, 'wb') as f:
                f.write(payload)
                f.flush()
                os.fsync(f.fileno())
            os.replace(temp_path, output_path)
            last_err = None
            break
        except FileNotFoundError as e:
            last_err = e
            print(f"Write attempt {attempt + 1}: tmp file vanished — retrying", file=sys.stderr)
            time.sleep(0.5)
        except OSError as e:
            last_err = e
            print(f"Write attempt {attempt + 1}: {type(e).__name__}: {e} — retrying", file=sys.stderr)
            time.sleep(0.5)
    if last_err is not None:
        # Last-ditch fallback: write directly to the destination. Loses
        # atomicity (a crash mid-write would leave a partial DB), but
        # at this point the user wants the sync to land more than they
        # want belt-and-suspenders. The iPod has its own iTunesDB.bak
        # we made before this writer ran, so partial-state recovery
        # exists at the next layer up.
        print(f"All atomic attempts failed; falling back to direct write to {output_path}",
              file=sys.stderr)
        with open(output_path, 'wb') as f:
            f.write(payload)
            f.flush()
            os.fsync(f.fileno())


def signed_song(t):
    """One library row -> the prepared song ipod_signed_db writes."""
    def text(key):
        return fold_for_ipod(str(t.get(key) or '')).strip()

    def count(key, top=9999):
        n = _safe_int(t.get(key, 0))
        return n if 0 < n <= top else 0

    title, artist, album = text('title'), text('artist'), text('album')

    def sort_label(display, key):
        # What the menus file it under ('Beatles' for 'The Beatles'), written
        # only when it isn't the name itself.
        label = t.get(key) if ipod_sort_keeps_the() else ipod_artist_sort_label(display, t.get(key))
        label = fold_for_ipod(str(label or '')).strip()
        return label if label and label != display else ''

    path = str(t.get('path') or '')
    marker = codec_marker_for_track(t)
    size, length = _safe_int(t.get('fileSize', 0)), _safe_int(t.get('duration', 0))
    rate = sample_rate_for_itunesdb(t.get('sampleRate', 0))
    if rate > 48000:
        rate = 44100     # a sync converts anything above 48 kHz; the field itself stops at 65,535
    br = _safe_int(t.get('bitRate', 0)) or _safe_int(t.get('bitrate', 0))
    if br <= 0 and size > 0 and length > 0:
        br = int(size * 8 / length)
    year = _safe_int(t.get('year', 0))
    added = 0
    try:
        added = int(time.mktime(time.strptime(str(t.get('dateAdded') or '')[:10], '%Y-%m-%d')))
    except (ValueError, OverflowError):
        pass
    played = _safe_int(t.get('lastPlayedAt', 0))
    return {
        'key': t['id'],
        # The same id the other writer gives a song (build_mhit_record): the same on every sync.
        'dbid': int.from_bytes(hashlib.sha1((str(t.get('audioFingerprint') or '') + '|' + path)
                                            .encode('utf-8')).digest()[:8], 'little') | 0x8000000000000000,
        'title': title, 'artist': artist, 'album': album, 'genre': text('genre'),
        'album_artist': text('albumArtist') or artist,
        'sort_title': sort_label(title, 'sortTitle'), 'sort_artist': sort_label(artist, 'sortArtist'),
        'sort_album': sort_label(album, 'sortAlbum') if album else '',
        'path': path, 'marker': marker, 'filetype': _FILETYPE_MHOD.get(marker, 'AAC audio file'),
        'size': size, 'length_ms': length, 'sample_rate': rate,
        'bitrate': min(2000, max(8, br)),
        'track': count('trackNumber'), 'tracks': count('trackCount'),
        'disc': count('discNumber', 255), 'discs': count('discCount', 255),
        'year': year if 1900 <= year <= 2100 else 0,
        'play_count': max(0, _safe_int(t.get('playCount', 0))),
        'played': ipod_signed_db.mac_time(played // 1000) if played > 0 else 0,
        'added': ipod_signed_db.mac_time(added),
    }


def signed_menu_orders(tracks):
    """The menu tables' order and sort text, from the same rules every other iPod uses."""
    if ipod_sort_keeps_the():
        def text(field, sort_field):
            return [_fold(t.get(field) or '' if sort_field is None else firmware_sort_text(t, field, sort_field))
                    for t in tracks]
        artists = text('artist', None)
    else:
        def text(field, sort_field):
            return [menu_sort_text(t, field, sort_field) for t in tracks]
        artists = text('artist', 'sortArtist')
    S = ipod_signed_db
    return {
        S.SORT_TITLE: (_sort_indices(tracks, 3), text('title', 'sortTitle')),
        S.SORT_ARTIST: (_sort_indices(tracks, 5), artists),
        S.SORT_ALBUM: (_sort_indices(tracks, 4), text('album', 'sortAlbum')),
        S.SORT_GENRE: (_sort_indices(tracks, 7), [_fold(t.get('genre') or '') for t in tracks]),
        # The library holds no composers: one empty entry, the songs in their own order.
        S.SORT_COMPOSER: (list(range(len(tracks))), [''] * len(tracks)),
    }


def write_signed_itunesdb(tracks, playlists, output_path, sign_guid, ipod_root=None, master_name=None,
                          artwork_out=None, artwork_report=None, artwork_map=None,
                          artwork_family=None, artwork_cache=None):
    """The song list an iPod classic accepts (core/ipod_signed_db.py). Raises
    before anything is written when sign_guid is not an iPod's id."""
    guid = ipod_signed_db.parse_guid(sign_guid)
    restat_file_sizes(tracks, output_path, ipod_root)
    art_report = artwork_report if artwork_report is not None else {}
    covers, model = prepare_artwork(tracks, ipod_root, artwork_out, art_report,
                                    artwork_map, artwork_family, artwork_cache)
    if model and not ipod_artwork.MODELS[model].get('sparseArtwork'):
        # Another model's cover sizes would be noise on this screen.
        art_report.update({'model': None, 'why': '%s covers are not for this iPod' % model})
        covers = None
    songs = [signed_song(t) for t in tracks]
    albums, artists = ipod_signed_db.assign_ids(songs, guid)
    entries = ipod_signed_db.assign_covers(songs, covers)
    if covers is not None:
        try:
            db, files = ipod_artwork.build_artwork_db(entries, ipod_artwork.COVER_FORMATS[model])
            ipod_artwork.parse_artworkdb(db)
            ipod_artwork.write_artwork_dir(artwork_out, db, files)
            art_report.update({'images': len(entries), 'bytes': len(db),
                               'ithmb': {k: len(v) for k, v in files.items()}})
        except Exception as e:  # noqa: BLE001 — the songs go without art
            ipod_artwork.clear_artwork_dir(artwork_out)
            art_report['error'] = f"{type(e).__name__}: {e}"
            art_report.pop('images', None)
            ipod_signed_db.assign_covers(songs, None)
            print(f"artwork: could not build ArtworkDB ({type(e).__name__}: {e}); writing songs without art",
                  file=sys.stderr)
    by_key = {s['key']: s['id'] for s in songs}
    lists = [(fold_for_ipod(str(p.get('name') or '')), [by_key[i] for i in p.get('trackIds', []) if i in by_key])
             for p in playlists]
    payload = ipod_signed_db.build(songs, albums, artists, lists, signed_menu_orders(tracks), guid,
                                   master_playlist_name(master_name))
    write_db_file(output_path, payload)
    print(f"Wrote signed iTunesDB: {len(payload):,} bytes, {len(songs)} songs, {len(albums)} albums, "
          f"{len(artists)} artists → {output_path}", file=sys.stderr)
    return len(songs)


def write_itunesdb(tracks, playlists, template_path, output_path, ipod_root=None, master_name=None,
                   artwork_out=None, artwork_report=None, artwork_map=None,
                   artwork_family=None, artwork_cache=None, sign_guid=None):
    """Rebuild the iPod iTunesDB from JakeTunes library data.
    master_name: the iPod's own name, written as the master playlist title.
    artwork_out: a LOCAL directory. When the iPod at ipod_root is a colour
      model core/ipod_artwork.py knows, ArtworkDB + .ithmb files land there
      (from each track's 'artworkPath') and the mhits carry the artwork
      fields. Any other iPod: the directory is left empty and no mhit byte
      changes. A failure here never fails the catalog: songs go without art.
    artwork_report: optional dict filled with what happened.
    artwork_map: optional {str(track id): cover path}; wins over a row's
      own 'artworkPath'.
    artwork_family: optional family Jake named for this iPod (the table's
      key, or 'none'); used only when nothing on the iPod names its model.
    artwork_cache: optional directory that keeps thumbnails between syncs.
    sign_guid: an iPod classic's own 16-digit id. Given, the signed song list
      a classic needs is written instead (core/ipod_signed_db.py); the template
      is not read. Every other iPod is written exactly as without it."""
    if sign_guid:
        return write_signed_itunesdb(tracks, playlists, output_path, sign_guid, ipod_root=ipod_root,
                                     master_name=master_name, artwork_out=artwork_out,
                                     artwork_report=artwork_report, artwork_map=artwork_map,
                                     artwork_family=artwork_family, artwork_cache=artwork_cache)
    restat_file_sizes(tracks, output_path, ipod_root)

    with open(template_path, 'rb') as f:
        existing = f.read()

    mhbd_hlen = struct.unpack_from('<I', existing, 4)[0]
    num_children = struct.unpack_from('<I', existing, 20)[0]

    # ── Parse existing mhsd sections ──
    sections = []
    pos = mhbd_hlen
    for _ in range(num_children):
        if pos >= len(existing) - 16:
            break
        hlen = struct.unpack_from('<I', existing, pos + 4)[0]
        total = struct.unpack_from('<I', existing, pos + 8)[0]
        typ  = struct.unpack_from('<I', existing, pos + 12)[0]
        sections.append({'type': typ, 'start': pos, 'hlen': hlen, 'total': total})
        pos += total

    # ── Get template mhit header from existing type-1 section ──
    type1 = next(s for s in sections if s['type'] == 1)
    mhlt_pos  = type1['start'] + type1['hlen']
    mhlt_hlen = struct.unpack_from('<I', existing, mhlt_pos + 4)[0]
    existing_track_count = struct.unpack_from('<I', existing, mhlt_pos + 8)[0]
    first_mhit = mhlt_pos + mhlt_hlen
    # 2026-08-05: an EMPTY existing DB has no mhit to use as a template.
    # `first_mhit` then points at whatever section follows the bare mhlt, the
    # "hlen" read from those bytes is garbage, and build_mhit_record crashes
    # (struct.error: buffer too small) BEFORE writing — leaving the device
    # with the old catalog and the sync stuck at "Writing iTunesDB...".
    # This is exactly the state a wiped/fresh card is in, so a single empty
    # sync used to brick every subsequent sync until a valid DB reappeared.
    # Fall back to a zeroed header large enough for every offset
    # build_mhit_record writes (persistent dbid pairs through 0xA8+8, and
    # mediatype at 0xD0). A short 0x9C template made unique-ifying 0x70/0xA8
    # a no-op and recreated the 500→~100 Songs collapse on activity sync.
    MHIT_HLEN_DEFAULT = 0xD4
    if existing_track_count == 0 or first_mhit + 8 > len(existing):
        template_mhit = bytearray(MHIT_HLEN_DEFAULT)
        struct.pack_into('<4s', template_mhit, 0, b'mhit')
        struct.pack_into('<I', template_mhit, 4, MHIT_HLEN_DEFAULT)
        print(f"No existing mhit to reuse (empty DB) — synthesized {MHIT_HLEN_DEFAULT}-byte template", file=sys.stderr)
    else:
        mhit_hlen  = struct.unpack_from('<I', existing, first_mhit + 4)[0]
        if mhit_hlen < MHIT_HLEN_DEFAULT or first_mhit + mhit_hlen > len(existing):
            template_mhit = bytearray(MHIT_HLEN_DEFAULT)
            struct.pack_into('<4s', template_mhit, 0, b'mhit')
            struct.pack_into('<I', template_mhit, 4, MHIT_HLEN_DEFAULT)
            print(f"Existing mhit template invalid (hlen={mhit_hlen}) — synthesized {MHIT_HLEN_DEFAULT}-byte template", file=sys.stderr)
        else:
            template_mhit = bytearray(existing[first_mhit : first_mhit + mhit_hlen])

    # ── Build path → dbid, path → per-track mhit header, path → extra mhods ──
    path_to_dbid = {}
    path_to_mhit = {}
    path_to_extra_mhods = {}   # mhods we don't rebuild (composer, comment, artwork refs, etc.)
    max_dbid = 0
    tp = first_mhit
    ex_count = struct.unpack_from('<I', existing, mhlt_pos + 8)[0]
    for _ in range(ex_count):
        if tp >= len(existing) - 4 or existing[tp:tp+4] != b'mhit':
            break
        h = struct.unpack_from('<I', existing, tp + 4)[0]
        t = struct.unpack_from('<I', existing, tp + 8)[0]
        dbid = struct.unpack_from('<I', existing, tp + 0x10)[0]
        max_dbid = max(max_dbid, dbid)
        # Save this track's own mhit header (preserves codec, bitrate, sample rate, etc.)
        track_mhit_hdr = bytes(existing[tp:tp+h])
        mc = struct.unpack_from('<I', existing, tp + 12)[0]
        mp = tp + h
        track_path = None
        extra_mhods = bytearray()
        for _ in range(mc):
            if existing[mp:mp+4] == b'mhod':
                mt   = struct.unpack_from('<I', existing, mp + 8)[0]
                mtyp = struct.unpack_from('<I', existing, mp + 12)[0]
                if mtyp == 2:  # path
                    slen = struct.unpack_from('<I', existing, mp + 28)[0]
                    if slen > 0:
                        track_path = existing[mp+40:mp+40+slen].decode('utf-16-le', errors='replace').rstrip('\x00')
                # Preserve mhods we don't rebuild (composer, comment, sort fields, artwork, etc.)
                if mtyp not in REBUILT_MHOD_TYPES:
                    extra_mhods += existing[mp:mp+mt]
                mp += mt
            else:
                break
        if track_path:
            path_to_dbid[track_path] = dbid
            path_to_mhit[track_path] = track_mhit_hdr
            if extra_mhods:
                path_to_extra_mhods[track_path] = bytes(extra_mhods)
        tp += t

    # ── Extract existing playlist headers & mhods ──
    master_mhyp_hdr = None
    template_t100 = None
    template_t102 = None
    existing_sort_keys = []
    name_to_mhyp_hdr = {}   # map playlist name → its 184-byte mhyp header

    for sec in sections:
        if sec['type'] not in (2, 3):
            continue
        mhlp_pos = sec['start'] + sec['hlen']
        if existing[mhlp_pos:mhlp_pos+4] != b'mhlp':
            continue
        mhlp_hlen = struct.unpack_from('<I', existing, mhlp_pos + 4)[0]
        pl_count = struct.unpack_from('<I', existing, mhlp_pos + 8)[0]

        yp = mhlp_pos + mhlp_hlen
        for _ in range(pl_count):
            if existing[yp:yp+4] != b'mhyp':
                break
            yh = struct.unpack_from('<I', existing, yp + 4)[0]
            yt = struct.unpack_from('<I', existing, yp + 8)[0]
            mc = struct.unpack_from('<I', existing, yp + 0x0C)[0]
            is_master_flag = struct.unpack_from('<I', existing, yp + 0x14)[0]

            pl_hdr = bytes(existing[yp:yp+yh])

            # Parse mhods to get name, type-100/102 templates, and sort key list
            cp = yp + yh
            pl_name = None
            for _ in range(mc):
                if existing[cp:cp+4] != b'mhod':
                    break
                mt = struct.unpack_from('<I', existing, cp + 8)[0]
                mtyp = struct.unpack_from('<I', existing, cp + 12)[0]

                if mtyp == 1:  # name string
                    slen = struct.unpack_from('<I', existing, cp + 28)[0]
                    if slen > 0:
                        pl_name = existing[cp+40:cp+40+slen].decode('utf-16-le', errors='replace').rstrip('\x00')
                if mtyp == 100 and not template_t100:
                    template_t100 = bytes(existing[cp:cp+mt])
                elif mtyp == 102 and not template_t102:
                    template_t102 = bytes(existing[cp:cp+mt])
                if is_master_flag and mtyp == 52:
                    sort_key = struct.unpack_from('<I', existing, cp + 24)[0]
                    if sort_key not in existing_sort_keys:
                        existing_sort_keys.append(sort_key)
                cp += mt

            if is_master_flag and not master_mhyp_hdr:
                master_mhyp_hdr = pl_hdr
            elif not is_master_flag and pl_name:
                name_to_mhyp_hdr[pl_name] = pl_hdr
            yp += yt
        break  # Only need one playlist section for templates

    existing_sort_keys = music_menu_sort_keys(existing_sort_keys)
    print(f"Type-52 sort keys (Music menus 3/4/5/7 always present): {existing_sort_keys}",
          file=sys.stderr)

    template_pl_mhods = (template_t100, template_t102)
    print(f"Template mhods: type100={len(template_t100) if template_t100 else 0}b, "
          f"type102={len(template_t102) if template_t102 else 0}b", file=sys.stderr)
    print(f"Master mhyp header: {'reused' if master_mhyp_hdr else 'new'}", file=sys.stderr)
    print(f"Matched {len(name_to_mhyp_hdr)} existing playlist headers by name", file=sys.stderr)

    # ── Assign dbids ──
    #
    # Each library entry must end up with a UNIQUE dbid in this sync. The
    # mhit record uses it, AND the master library playlist's mhip records
    # use it — so if two entries share a dbid, the iPod hardware "Songs"
    # view (which walks mhip and dedupes by dbid) silently collapses them
    # and reports "1 of N-k" instead of "1 of N". User-visible symptom:
    # iTunesDB has 4550 tracks, click-wheel hardware shows "1 of 4542".
    #
    # The collision source is `path_to_dbid` itself — built from the
    # existing iTunesDB. If a prior sync ever wrote two different paths
    # with the same dbid (which has happened in this codebase's history),
    # both library entries pointing at those paths inherit the duplicate
    # dbid and we propagate the bug forward forever.
    #
    # Defense: track which dbids we've already claimed in this sync. If
    # the prior dbid is already taken, allocate a fresh one. The mhit
    # record + the mhip reference both pull from track_dbids, so this
    # one fix-up keeps both consistent.
    track_dbids = {}
    used_dbids = set()
    collisions = 0
    next_dbid = max_dbid + 2
    for t in tracks:
        path = t.get('path', '')
        candidate = path_to_dbid.get(path)
        if candidate is None or candidate in used_dbids:
            if candidate is not None and candidate in used_dbids:
                collisions += 1
            candidate = next_dbid
            next_dbid += 2
        track_dbids[t['id']] = candidate
        used_dbids.add(candidate)
    if collisions > 0:
        print(f"dbid collision dedupe: reassigned {collisions} duplicate dbids", file=sys.stderr)

    reused = sum(1 for t in tracks if t.get('path', '') in path_to_mhit)
    new_count = len(tracks) - reused
    extra_count = sum(1 for t in tracks if t.get('path', '') in path_to_extra_mhods)
    print(f"Existing: {ex_count} tracks, max_dbid={max_dbid}", file=sys.stderr)
    print(f"Writing: {len(tracks)} tracks ({reused} reused headers, {new_count} new, {extra_count} with preserved extra mhods)", file=sys.stderr)

    # ── Build type 1: track list ──
    mhlt = bytearray(92)
    struct.pack_into('<4s', mhlt, 0, b'mhlt')
    struct.pack_into('<I', mhlt, 4, 92)
    struct.pack_into('<I', mhlt, 8, len(tracks))

    def build_track_data(art_covers):
        """art_covers None = artwork off (every mhit byte as before this
        feature); a dict = colour iPod: every mhit gets its artwork fields."""
        data = bytearray(mhlt)
        entries = []
        for t in tracks:
            # Use track's own existing mhit header if available (preserves codec, bitrate, etc.)
            path = t.get('path', '')
            is_new = path not in path_to_mhit
            per_track_hdr = path_to_mhit.get(path, template_mhit)
            extra_mhods = path_to_extra_mhods.get(path)
            rec = build_mhit_record(t, track_dbids[t['id']], per_track_hdr,
                                    extra_mhods=extra_mhods, is_new=is_new)
            if art_covers is not None:
                cover = art_covers.get(t['id'])
                if cover:
                    # Non-sparse (iPod Video): one artwork id per song, in order.
                    image_id = ipod_artwork.ARTWORK_MIN_ID + len(entries)
                    rec = ipod_artwork.patch_mhit_artwork(rec, image_id, cover['size'])
                    entries.append({'id': image_id, 'song_id': ipod_artwork.song_id_of(rec),
                                    'cover': cover})
                else:
                    rec = ipod_artwork.patch_mhit_artwork(rec, 0, 0)
            data += rec
        return data, entries

    art_report = artwork_report if artwork_report is not None else {}
    art_covers, art_model = prepare_artwork(tracks, ipod_root, artwork_out, art_report,
                                            artwork_map, artwork_family, artwork_cache)

    track_data, art_entries = build_track_data(art_covers)
    if art_covers is not None:
        try:
            art_db, art_files = ipod_artwork.build_artwork_db(
                art_entries, ipod_artwork.COVER_FORMATS[art_model])
            ipod_artwork.parse_artworkdb(art_db)   # never hand over a DB we can't read back
            ipod_artwork.write_artwork_dir(artwork_out, art_db, art_files)
            art_report.update({'images': len(art_entries), 'bytes': len(art_db),
                               'ithmb': {k: len(v) for k, v in art_files.items()}})
            print(f"artwork: ArtworkDB {len(art_db):,} bytes, {len(art_entries)} song(s) with a cover, "
                  + ', '.join(f"{k} {len(v):,}" for k, v in sorted(art_files.items())), file=sys.stderr)
        except Exception as e:  # noqa: BLE001 — rebuild the songs without art
            ipod_artwork.clear_artwork_dir(artwork_out)
            art_report['error'] = f"{type(e).__name__}: {e}"
            art_report.pop('images', None)
            print(f"artwork: could not build ArtworkDB ({type(e).__name__}: {e}); writing songs without art",
                  file=sys.stderr)
            track_data, _ = build_track_data(None)

    type1_mhsd = bytearray(96)
    struct.pack_into('<4s', type1_mhsd, 0, b'mhsd')
    struct.pack_into('<I', type1_mhsd, 4, 96)
    struct.pack_into('<I', type1_mhsd, 8, 96 + len(track_data))
    struct.pack_into('<I', type1_mhsd, 12, 1)
    type1_section = bytes(type1_mhsd) + bytes(track_data)

    # ── Build type-52 sort index mhods for master playlist ──
    sort_mhods = []
    for sk in existing_sort_keys:
        sorted_idx = _sort_indices(tracks, sk)
        sort_mhods.append(build_sort_mhod(sk, sorted_idx))
    print(f"Built {len(sort_mhods)} type-52 sort index mhods", file=sys.stderr)

    # ── Build playlist data (shared by types 2 and 3) ──
    all_dbids = [track_dbids[t['id']] for t in tracks]
    total_pl = 1 + len(playlists)

    mhlp = bytearray(92)
    struct.pack_into('<4s', mhlp, 0, b'mhlp')
    struct.pack_into('<I', mhlp, 4, 92)
    struct.pack_into('<I', mhlp, 8, total_pl)

    pl_data = bytearray(mhlp)
    pl_data += build_mhyp_record(master_name, all_dbids, is_master=True,
                                  template_header=master_mhyp_hdr,
                                  template_mhods=template_pl_mhods,
                                  sort_mhods=sort_mhods)
    for pl in playlists:
        pl_name = pl.get('name', '')
        pl_dbids = [track_dbids[tid] for tid in pl.get('trackIds', []) if tid in track_dbids]
        existing_hdr = name_to_mhyp_hdr.get(pl_name)
        pl_data += build_mhyp_record(pl_name, pl_dbids, is_master=False,
                                      template_header=existing_hdr,
                                      template_mhods=template_pl_mhods)

    def wrap_mhsd(typ, payload):
        h = bytearray(96)
        struct.pack_into('<4s', h, 0, b'mhsd')
        struct.pack_into('<I', h, 4, 96)
        struct.pack_into('<I', h, 8, 96 + len(payload))
        struct.pack_into('<I', h, 12, typ)
        return bytes(h) + bytes(payload)

    type2_section = wrap_mhsd(2, pl_data)
    type3_section = wrap_mhsd(3, pl_data)

    # ── Build mhsd type 4 (album list) from current library data ──
    #
    # Prior versions of write_itunesdb copied mhsd type 4 verbatim from the
    # existing template, which meant the iPod's "Music > Artists/Albums"
    # views never picked up newly-imported albums until the album list was
    # rebuilt by some other tool. The 2026-04-26 investigation traced
    # missing artists (Hannah Jadagu et al.) on the iPod to this exact
    # gap — current library had ~787 albums but the on-iPod mhia list
    # was frozen at 211.
    #
    # Each mhia record is 0x58 bytes of header + 0..3 child mhods. The
    # mhia mhod types are 200=album, 201=artist, 202=albumArtist (NOT
    # the same as track-mhod types 1/2/3/4/5 — different namespace).
    album_tuples = album_tuples_for_itunesdb(tracks)

    def build_album_mhod(mhod_type, s):
        sb = s.encode('utf-16-le')
        rec = bytearray(0x28)
        struct.pack_into('<4s', rec, 0x00, b'mhod')
        struct.pack_into('<I', rec, 0x04, 0x18)
        struct.pack_into('<I', rec, 0x08, 0x28 + len(sb))
        struct.pack_into('<I', rec, 0x0C, mhod_type)
        struct.pack_into('<I', rec, 0x18, 0x00000001)
        struct.pack_into('<I', rec, 0x1C, len(sb))
        struct.pack_into('<I', rec, 0x20, 0x00000001)
        return bytes(rec) + sb

    def build_mhia(album_id, artist, album_artist, album):
        children = b''
        n = 0
        if album:
            children += build_album_mhod(200, album); n += 1
        if artist:
            children += build_album_mhod(201, artist); n += 1
        if album_artist:
            children += build_album_mhod(202, album_artist); n += 1
        hdr = bytearray(0x58)
        struct.pack_into('<4s', hdr, 0x00, b'mhia')
        struct.pack_into('<I', hdr, 0x04, 0x58)
        struct.pack_into('<I', hdr, 0x08, 0x58 + len(children))
        struct.pack_into('<I', hdr, 0x0C, n)
        struct.pack_into('<I', hdr, 0x10, album_id)
        return bytes(hdr) + children

    mhia_blocks = b''
    for i, (a, aa, al) in enumerate(album_tuples, start=1):
        mhia_blocks += build_mhia(0x100000 + i, a, aa, al)

    mhla = bytearray(92)
    struct.pack_into('<4s', mhla, 0, b'mhla')
    struct.pack_into('<I', mhla, 4, 92)
    struct.pack_into('<I', mhla, 8, len(album_tuples))
    type4_section = wrap_mhsd(4, bytes(mhla) + mhia_blocks)
    print(f"Built mhsd type 4 with {len(album_tuples)} albums", file=sys.stderr)

    # ── Assemble final database ──
    #
    # 2026-07-24 ROOT-CAUSE FIX (non-deterministic partial song count: device
    # showed 8 / 299 / 366 / 402 for a structurally-perfect 500-track DB).
    # The old code appended datasets in the TEMPLATE's order — which was
    # [4, 1, 3, 2, 5], i.e. the album list BEFORE the track list — and, worse,
    # copied any non-1/2/3/4 dataset (a stale type-5 mhlp) VERBATIM from the
    # previous library's DB. On this iPod that stale type-5 held playlist items
    # (mhip) pointing at track ids from an 8,671-track library that no longer
    # exist in the 500-track list; the Mini firmware silently aborts its index
    # build the moment it dereferences a missing id, rendering only the tracks
    # it processed before the abort — a different count each time.
    #
    # The cure is a clean, standard, correctly-ordered DB built ONLY from
    # current data: the TRACK LIST FIRST (type 1), then playlists (type 2),
    # then the freshly-rebuilt album list (type 4). The duplicate type-3
    # (identical payload to type 2) and the stale verbatim type-5 are dropped
    # entirely, and mhbd's child count is corrected to match.
    datasets_out = [type1_section, type2_section, type4_section]
    body = bytearray()
    for ds in datasets_out:
        body += ds

    mhbd = bytearray(existing[:mhbd_hlen])
    struct.pack_into('<I', mhbd, 8, mhbd_hlen + len(body))       # total length
    struct.pack_into('<I', mhbd, 20, len(datasets_out))         # num_children (offset 0x14; see line ~699)

    write_db_file(output_path, bytes(mhbd) + bytes(body))

    final_size = mhbd_hlen + len(body)
    print(f"Wrote iTunesDB: {final_size:,} bytes → {output_path}", file=sys.stderr)
    return len(tracks)


if __name__ == "__main__":
    # ── Write mode: rebuild iPod DB from JakeTunes library ──
    if '--write' in sys.argv:
        idx = sys.argv.index('--write')
        db_path = sys.argv[idx + 1] if idx + 1 < len(sys.argv) else None
        if not db_path:
            print("Usage: db_reader.py --write <output_path> [--template <itunesdb>] [--ipod-root <mount>] [--artwork-out <local dir>]", file=sys.stderr)
            sys.exit(1)
        template = db_path
        if '--template' in sys.argv:
            tidx = sys.argv.index('--template')
            template = sys.argv[tidx + 1] if tidx + 1 < len(sys.argv) else db_path
        root = None
        if '--ipod-root' in sys.argv:
            ridx = sys.argv.index('--ipod-root')
            root = sys.argv[ridx + 1] if ridx + 1 < len(sys.argv) else None
        art_out = None
        if '--artwork-out' in sys.argv:
            aidx = sys.argv.index('--artwork-out')
            art_out = sys.argv[aidx + 1] if aidx + 1 < len(sys.argv) else None
        art_map = None
        if '--artwork-map' in sys.argv:
            midx = sys.argv.index('--artwork-map')
            try:
                with open(sys.argv[midx + 1], 'r', encoding='utf-8') as f:
                    art_map = json.load(f)
                if not isinstance(art_map, dict):
                    art_map = None
            except (IndexError, OSError, ValueError) as e:
                print(f"artwork: map unreadable ({type(e).__name__}); no covers this sync", file=sys.stderr)
                art_map = None
        art_family = None
        if '--artwork-family' in sys.argv:
            fidx = sys.argv.index('--artwork-family')
            art_family = sys.argv[fidx + 1] if fidx + 1 < len(sys.argv) else None
        art_cache = None
        if '--artwork-cache' in sys.argv:
            cidx = sys.argv.index('--artwork-cache')
            art_cache = sys.argv[cidx + 1] if cidx + 1 < len(sys.argv) else None
        sign_guid = None
        if '--sign-guid' in sys.argv:
            # Asked to sign but not told with what: stop. An unsigned list on
            # an iPod that needs a signed one is an iPod with no songs.
            gidx = sys.argv.index('--sign-guid')
            sign_guid = sys.argv[gidx + 1] if gidx + 1 < len(sys.argv) else ''
            try:
                ipod_signed_db.parse_guid(sign_guid)
            except ipod_signed_db.BadGuid as e:
                print(f"--sign-guid: {e}; nothing written", file=sys.stderr)
                sys.exit(1)
        input_data = json.load(sys.stdin)
        art_report = {}
        count = write_itunesdb(
            input_data['tracks'],
            input_data.get('playlists', []),
            template,
            db_path,
            ipod_root=root,
            master_name=input_data.get('masterName'),
            artwork_out=art_out,
            artwork_report=art_report,
            artwork_map=art_map,
            artwork_family=art_family,
            artwork_cache=art_cache,
            sign_guid=sign_guid,
        )
        out = {'ok': True, 'count': count}
        if art_out is not None:
            out['artwork'] = art_report
        json.dump(out, sys.stdout)
        sys.exit(0)

    # ── Read mode: parse iPod DB and output JSON ──
    json_mode = '--json' in sys.argv
    args = [a for a in sys.argv[1:] if a != '--json']
    db_path = args[0] if args else IPOD_PATH

    tracks = parse_tracks(db_path)
    tracks = enrich_tracks(tracks)
    tracks = add_file_sizes(tracks)
    ipod_playlists = parse_playlists(db_path, tracks)

    if json_mode:
        # Strip internal dbid before outputting
        clean_tracks = [{k: v for k, v in t.items() if k != 'dbid'} for t in tracks]
        json.dump({'tracks': clean_tracks, 'playlists': ipod_playlists}, sys.stdout, ensure_ascii=False)
    else:
        for t in tracks[:25]:
            print(f"{t.get('artist','?')} — {t.get('title','?')} [{t.get('album','?')}] ({t.get('year','')}) added:{t.get('dateAdded','')}")
        print(f"\n{len(tracks)} total tracks parsed")
