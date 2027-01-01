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
import shutil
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
    return (artist, album) if album and artist else None


def wanted_tags(song, album):
    """What a song gets. `album` is its album's measured songs, or None."""
    out = {TRACK_KEYS[0]: gain_tag(song["lufs"]), TRACK_KEYS[1]: peak_tag(song["peak"])}
    if album:
        out[ALBUM_KEYS[0]] = gain_tag(album_loudness([(s["lufs"], s["seconds"]) for s in album]))
        out[ALBUM_KEYS[1]] = peak_tag(max(s["peak"] for s in album))
    return out


def already_done(present, in_album):
    need = TRACK_KEYS + (ALBUM_KEYS if in_album else ())
    return all(k in present for k in need)


def needs_library_ok(path, home):
    real = os.path.realpath(path)
    return any(p == root or p.startswith(root + "/") for p in (path, real)
               for root in (f"{home}/Music2", f"{home}/Music/JakeTunesLibrary", "/Volumes"))


# ── Files ──

def read_song(path):
    from mutagen import File
    easy, raw = File(path, easy=True), File(path)
    first = lambda k: ((easy.tags or {}).get(k) or [None])[0]
    return {"path": path, "seconds": raw.info.length, "present": set(rg_values(raw)),
            "tags": {k: first(k) for k in ("album", "albumartist", "artist")}}


def rg_values(raw):
    """{REPLAYGAIN_…: value} in an open mutagen file, whatever the capitals."""
    out = {}
    for key in list(raw.tags or {}):
        name = key.split(":")[-1].upper()
        if name in TRACK_KEYS + ALBUM_KEYS:
            v = raw.tags[key]
            v = v[0] if isinstance(v, list) else v.text[0]
            out[name] = v.decode() if isinstance(v, bytes) else str(v)
    return out


def other_tags(raw):
    return {k: repr(raw.tags[k]) for k in (raw.tags or {}) if k.split(":")[-1].upper() not in TRACK_KEYS + ALBUM_KEYS}


def write_tags(path, values):
    from mutagen.id3 import TXXX
    from mutagen.mp3 import MP3
    from mutagen.mp4 import MP4
    f = MP3(path) if path.lower().endswith(".mp3") else MP4(path)
    if f.tags is None:
        f.add_tags()
    for key in [k for k in f.tags if k.split(":")[-1].upper() in TRACK_KEYS + ALBUM_KEYS]:
        del f.tags[key]
    for name, v in values.items():
        if isinstance(f, MP3):
            f.tags.add(TXXX(encoding=3, desc=name, text=[v]))
        else:
            f.tags[f"----:com.apple.iTunes:{name}"] = [v.encode()]
    f.save()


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


def tag(path, values):
    """Tag a copy, prove the audio and every other tag are the same, then swap it in."""
    from mutagen import File
    base, ext = os.path.splitext(path)
    copy, before = f"{base}{PARTIAL}{ext}", os.stat(path)
    try:
        shutil.copy2(path, copy)
        write_tags(copy, values)
        was, now = File(path), File(copy)
        if audio_md5(path) != audio_md5(copy):
            raise ValueError("the audio of the tagged copy differs; the song was left alone")
        if other_tags(was) != other_tags(now) or rg_values(now) != values:
            raise ValueError("another tag moved in the tagged copy; the song was left alone")
        after = os.stat(path)
        if (before.st_size, before.st_mtime_ns) != (after.st_size, after.st_mtime_ns):
            raise ValueError("the song changed meanwhile; left alone")
        os.utime(copy)
        with open(copy, "rb") as f:
            os.fsync(f.fileno())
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
    def done(s):
        return not a.force and already_done(s["present"], s["album"] is not None)
    # One new song changes its whole album's number, so an album is done only when all of it is.
    todo = [s for s in songs if not (all(map(done, albums[s["album"]])) if s["album"] else done(s))]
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
