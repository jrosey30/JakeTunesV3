#!/usr/bin/env python3
"""Write ReplayGain tags (how loud a song is, and how loud its album is). Tags only, never the audio.

Run by hand; the app never runs it. Nothing in JakeTunes reads these tags yet.

Install, once, outside the repo:
    python3 -m venv ~/.jaketunes-loudness
    ~/.jaketunes-loudness/bin/pip install 'ffmpeg-normalize==1.47.10'      # brings mutagen; ffmpeg comes from Homebrew

Run (give it files or folders; there is no default):
    ~/.jaketunes-loudness/bin/python scripts/replaygain-tags.py <file or folder>...            # dry run: measures, changes nothing
    ~/.jaketunes-loudness/bin/python scripts/replaygain-tags.py <file or folder>... --apply    # writes the tags
    --force          measure and tag songs that have the tags already
    --jobs N         songs measured at once (default 2)
    --library-ok     needed with --apply for the real library or anything on a mount: every file it
                     tags is a changed file, so each one is synced, backed up and sent to the iPods again

ffmpeg-normalize measures (EBU R128, reference -18 LUFS). Its own --replaygain writes only the song's
gain, so the tags are written here: song gain and peak, and where the song names an album, the album's.
An album's loudness is its songs' energy averaged by length, so the steps between its songs stay; give
it whole albums. FLAC is skipped: ffmpeg-normalize's tag-only mode does not do it.

Each song is tagged on a copy beside it. The copy replaces the song only if its audio packets are
byte-identical and no other tag moved; the file's times are not kept, because the file did change.
"""
import argparse
import json
import math
import os
import stat
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

TARGET_LUFS = -18.0
TAGGABLE = {".m4a", ".mp3"}
AUDIO = TAGGABLE | {".flac", ".ogg", ".opus", ".wav", ".aif", ".aiff", ".aac"}
TRACK_KEYS = ("REPLAYGAIN_TRACK_GAIN", "REPLAYGAIN_TRACK_PEAK")
ALBUM_KEYS = ("REPLAYGAIN_ALBUM_GAIN", "REPLAYGAIN_ALBUM_PEAK")
PARTIAL = ".jt-loudness"


# ── The rules (no imports, tested by src/main/__tests__/replaygain-tags.test.ts) ──

def gain_tag(lufs):
    return f"{TARGET_LUFS - lufs:.2f} dB"


def peak_tag(true_peak_db):
    return f"{10 ** (true_peak_db / 20):.6f}"


def measurable(lufs, peak):
    return all(isinstance(v, (int, float)) and math.isfinite(v) for v in (lufs, peak)) and lufs > -70


def album_loudness(songs):
    """[(lufs, seconds)] -> the album's loudness: energy averaged by length."""
    total = sum(s for _, s in songs)
    return 10 * math.log10(sum(s * 10 ** (l / 10) for l, s in songs) / total)


def album_key(tags):
    """Songs of one album, or None: a song with no album is on its own."""
    album = (tags.get("album") or "").strip().casefold()
    artist = (tags.get("albumartist") or tags.get("artist") or "").strip().casefold()
    if album and tags.get("compilation"):
        return ("a compilation", album)
    return (artist, album) if album and artist else None


def wanted_tags(song, album):
    """What a song gets. `album` is its album's measured songs, or None."""
    out = {TRACK_KEYS[0]: gain_tag(song["lufs"]), TRACK_KEYS[1]: peak_tag(song["peak"])}
    if album:
        out[ALBUM_KEYS[0]] = gain_tag(album_loudness([(s["lufs"], s["seconds"]) for s in album]))
        out[ALBUM_KEYS[1]] = peak_tag(max(s["peak"] for s in album))
    return out


def already_done(songs):
    """Songs of one album (or one song on its own), each {name: value}: all tagged, and as one album."""
    need = TRACK_KEYS + (ALBUM_KEYS if len(songs) > 1 or any(k in songs[0] for k in ALBUM_KEYS) else ())
    return (all(k in s for s in songs for k in need)
            and all(len({s.get(k) for s in songs}) == 1 for k in ALBUM_KEYS))


def guarded_roots(home):
    """The real library and every mount, as the disk knows them (any spelling, any link)."""
    roots = [f"{home}/Music2", f"{home}/Music/JakeTunesLibrary"]
    return {(s.st_dev, s.st_ino) for s in (_stat(r) for r in roots) if s}


def _stat(p):
    try:
        return os.stat(p)
    except OSError:
        return None


def needs_library_ok(path, home):
    """Is it in the real library, or on another disk than the home folder?"""
    roots, here, p = guarded_roots(home), _stat(home), os.path.realpath(path)
    at = _stat(p) or _stat(os.path.dirname(p))
    if at is None or here is None or at.st_dev != here.st_dev:
        return True
    while True:
        st = _stat(p)
        if st and (st.st_dev, st.st_ino) in roots:
            return True
        if os.path.dirname(p) == p:
            return False
        p = os.path.dirname(p)


# ── Files ──

def read_song(path):
    from mutagen import File
    easy, raw = File(path, easy=True), File(path)
    first = lambda k: ((easy.tags or {}).get(k) or [None])[0]
    return {"path": path, "seconds": raw.info.length, "present": rg_values(raw),
            "tags": {**{k: first(k) for k in ("album", "albumartist", "artist")}, "compilation": is_compilation(raw)}}


def is_compilation(raw):
    v = (raw.tags or {}).get("cpil") or getattr((raw.tags or {}).get("TCMP"), "text", None)
    return str(v[0] if isinstance(v, list) and v else v) in ("True", "1")


def open_tags(path):
    """The file as it is written: an MP3's frames are not translated to a newer ID3."""
    from mutagen.id3 import ID3, ID3NoHeaderError
    from mutagen.mp4 import MP4
    if not path.lower().endswith(".mp3"):
        return MP4(path)
    try:
        return ID3(path, translate=False)
    except ID3NoHeaderError:
        return None


def rg_values(raw):
    """{REPLAYGAIN_…: value} in an open mutagen file, whatever the capitals."""
    out, tags = {}, tags_of(raw)
    for key in list(tags):
        name = key.split(":")[-1].upper()
        if name in TRACK_KEYS + ALBUM_KEYS:
            v = tags[key]
            v = v[0] if isinstance(v, list) else v.text[0]
            out[name] = v.decode() if isinstance(v, bytes) else str(v)
    return out


def tags_of(raw):
    return {} if raw is None else raw if not hasattr(raw, "tags") else raw.tags or {}


def other_tags(raw):
    return {k: repr(tags_of(raw)[k]) for k in tags_of(raw) if k.split(":")[-1].upper() not in TRACK_KEYS + ALBUM_KEYS}


def write_tags(path, values):
    from mutagen.id3 import ID3, TXXX
    f = open_tags(path)
    if path.lower().endswith(".mp3"):
        if f is not None and f.version[:2] == (2, 2):
            raise ValueError("its ID3 2.2 tag can't be kept as it is; left alone")
        f, minor, old = f if f is not None else ID3(), 3 if f is None else f.version[1], id3v1(path)
        for key in [k for k in f if k.split(":")[-1].upper() in TRACK_KEYS + ALBUM_KEYS]:
            del f[key]
        for name, v in values.items():
            f.add(TXXX(encoding=0, desc=name, text=[v]))
        f.save(path, v2_version=minor)
        if old and id3v1(path):   # mutagen writes the old tag at the end again from the new one
            with open(path, "r+b") as out:
                out.seek(-128, os.SEEK_END)
                out.write(old)
        return
    if f.tags is None:
        f.add_tags()
    for key in [k for k in f.tags if k.split(":")[-1].upper() in TRACK_KEYS + ALBUM_KEYS]:
        del f.tags[key]
    for name, v in values.items():
        f.tags[f"----:com.apple.iTunes:{name}"] = [v.encode()]
    f.save()


def id3v1(path):
    with open(path, "rb") as f:
        f.seek(0, os.SEEK_END)
        if f.tell() < 128:
            return None
        f.seek(-128, os.SEEK_END)
        end = f.read()
    return end if end.startswith(b"TAG") else None


def audio_md5(path):
    r = subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-i", path, "-map", "0:a", "-c", "copy", "-f", "md5", "-"],
                       capture_output=True, text=True, check=True)
    return r.stdout.strip()


def measure(song):
    r = subprocess.run([sys.executable, "-m", "ffmpeg_normalize", song["path"], "--replaygain", "--dry-run", "--print-stats",
                        "--quiet", "-t", str(TARGET_LUFS)], capture_output=True, text=True)
    stats = (json.loads(r.stdout)[0].get("ebu_pass1") or {}) if r.returncode == 0 and r.stdout.strip() else {}
    lufs, peak = stats.get("input_i"), stats.get("input_tp")
    if not measurable(lufs, peak):
        raise ValueError((r.stderr.strip().splitlines() or ["no measurable loudness"])[-1])
    return {**song, "lufs": lufs, "peak": peak}


def same_file(a, b):
    return (a.st_size, a.st_mtime_ns, a.st_ino) == (b.st_size, b.st_mtime_ns, b.st_ino)


def tag(path, values):
    """Tag a copy, prove the audio and every other tag are the same, then swap it in."""
    base, ext = os.path.splitext(path)
    copy, before = f"{base}{PARTIAL}{ext}", os.stat(path)
    try:
        # cp keeps what Python's copy drops on a Mac: Finder tags, other attributes, permissions.
        subprocess.run(["cp", "-p", path, copy], check=True, capture_output=True)
        write_tags(copy, values)
        was, now = open_tags(path), open_tags(copy)
        if audio_md5(path) != audio_md5(copy):
            raise ValueError("the audio of the tagged copy differs; the song was left alone")
        if other_tags(was) != other_tags(now) or rg_values(now) != values:
            raise ValueError("another tag moved in the tagged copy; the song was left alone")
        os.utime(copy)
        with open(copy, "rb") as f:
            os.fsync(f.fileno())
        if not same_file(before, os.stat(path)):
            raise ValueError("the song changed meanwhile; left alone")
        os.replace(copy, path)
    finally:
        if os.path.exists(copy):
            os.unlink(copy)


def find(inputs):
    for p in inputs:
        p = os.path.abspath(os.path.expanduser(p))
        if not os.path.isdir(p):
            yield p
            continue
        for root, dirs, names in os.walk(p):
            dirs.sort()
            yield from (os.path.join(root, n) for n in sorted(names)
                        if os.path.splitext(n)[1].lower() in AUDIO and not n.startswith(".") and PARTIAL not in n)


def main():
    a = argparse.ArgumentParser(description="ReplayGain tags only. A dry run unless --apply.")
    a.add_argument("paths", nargs="+")
    for flag in ("--apply", "--force", "--library-ok"):
        a.add_argument(flag, action="store_true")
    a.add_argument("--jobs", type=int, default=2)
    a = a.parse_args()

    files = list(dict.fromkeys(find(a.paths)))
    if a.apply and not a.library_ok and any(needs_library_ok(f, os.path.expanduser("~")) for f in files):
        sys.exit("These files are in the real library or on a mount. Tagging changes every one of them, so each is synced, "
                 "backed up and sent to the iPods again. Add --library-ok if that is what you want. Nothing was changed.")
    skipped, failed, songs = [], [], []
    for f in files:
        ext = os.path.splitext(f)[1].lower()
        if ext not in TAGGABLE:
            skipped.append((f, f"ffmpeg-normalize has no tag-only mode for {ext or 'this'} files"))
        elif os.path.islink(f) or not os.path.isfile(f):
            skipped.append((f, "not a file here"))
        elif getattr(os.stat(f), "st_flags", 0) & (stat.UF_IMMUTABLE | stat.SF_IMMUTABLE):
            skipped.append((f, "locked in the Finder"))
        else:
            try:
                songs.append(read_song(f))
            except Exception as e:
                failed.append((f, str(e) or type(e).__name__))

    albums = {}
    for s in songs:
        s["album"] = album_key(s["tags"])
        if s["album"]:
            albums.setdefault(s["album"], []).append(s)
    # One new song changes its whole album's number, so an album is done only when all of it is.
    def done(s):
        return not a.force and already_done([x["present"] for x in (albums[s["album"]] if s["album"] else [s])])
    todo = [s for s in songs if not done(s)]
    skipped += [(s["path"], "tagged already") for s in songs if s not in todo]

    def try_measure(s):
        try:
            return measure(s)
        except Exception as e:
            return {**s, "error": str(e)}
    with ThreadPoolExecutor(max(1, a.jobs)) as pool:
        measured = list(pool.map(try_measure, todo))
    bad_albums = {s["album"] for s in measured if "error" in s and s["album"]}
    by_album = {}
    for s in measured:
        if s["album"] and s["album"] not in bad_albums:
            by_album.setdefault(s["album"], []).append(s)

    tagged = 0
    for s in measured:
        if "error" in s:
            failed.append((s["path"], s["error"]))
            continue
        values = wanted_tags(s, by_album.get(s["album"]))
        if values == s["present"]:   # an album with a song that can't be measured is looked at every time, never rewritten
            skipped.append((s["path"], "the same tags already"))
            continue
        print(f"{'tag' if a.apply else 'would tag'}  {s['path']}\n    measured {s['lufs']:.1f} LUFS, peak {s['peak']:.1f} dB"
              f"  ->  song {values[TRACK_KEYS[0]]}" + (f", album {values[ALBUM_KEYS[0]]}" if ALBUM_KEYS[0] in values else ""))
        if a.apply:
            try:
                tag(s["path"], values)
            except Exception as e:
                failed.append((s["path"], str(e)))
                continue
        tagged += 1

    for f, why in skipped:
        print(f"skipped  {f}\n    {why}")
    for f, why in failed:
        print(f"failed  {f}\n    {why}")
    print(f"\n{len(files)} scanned, {tagged} {'tagged' if a.apply else 'would be tagged'}, {len(skipped)} skipped, {len(failed)} failed"
          + ("" if a.apply else "\nDry run: nothing was changed (add --apply)."))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
