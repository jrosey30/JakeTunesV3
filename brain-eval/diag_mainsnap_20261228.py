# Night 2026-12-28 — why did 46 MAIN-index vectors change with REAL cosine
# deltas (down to 0.853) on a tempo/meaning catch-up night, when the plain
# doctrine says those catch-ups shouldn't move main text at all?
#
# ANSWER (proven below): the NEW vectors are bit-exact embeds of the CURRENT
# plain baseText (cos 1.000000 on 3/3 probed ids). The OLD vectors were
# STALE — last embedded at enrich night (desc `at` = 2026-10-12..11-09, when
# these tracks were bpm-less), before later laptop re-tag/override waves moved
# their effective genre/album/year. The first re-embed trigger since (tonight's
# tempo catch-up: bpm landed 12-26 via metadata-overrides) snapped them to
# current text. Benign class: "stale-text snap on first re-embed", NOT a
# doctrine violation (nothing folded into main text).
#
# Corollary: 12-27's Aki Oke 11589 explanation ("main index encodes ★ by
# design") is a pre-plain-era story — plain baseText carries no ★/plays; that
# change was most likely this same stale-snap class.
import json, struct, os, sys
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("JT_STATE_DIR", "/tmp/brain-snap-20261228")
import run_eval as R

OLD, NEW = "/tmp/brain-snap-20261227", "/tmp/brain-snap-20261228"

def read_raw(path):
    blob = open(path, "rb").read()
    assert blob[0:4] == b"EMBD", path
    dim = struct.unpack_from("<H", blob, 6)[0]
    count = struct.unpack_from("<I", blob, 8)[0]
    off, out = 12, {}
    for _ in range(count):
        tid = struct.unpack_from("<I", blob, off)[0]; off += 4
        out[tid] = np.frombuffer(blob[off:off + dim * 4], dtype=np.float32); off += dim * 4
    return out

new = read_raw(f"{NEW}/embeddings.bin")
old = read_raw(f"{OLD}/embeddings.bin")

lib = json.load(open(f"{NEW}/library.json"))
tracks = lib.get("tracks", lib) if isinstance(lib, dict) else lib
byid = {int(t["id"]): t for t in tracks}
ov = json.load(open(f"{NEW}/metadata-overrides.json"))

def base_text(i):
    """baseText twin (src/common/embedding-text.ts) + the trainer's override merge."""
    t = dict(byid[i])
    f = (ov.get(str(i)) or {}).get("fields", {})
    for k in ("artist", "title", "album", "genre", "year"):
        if k in f and f[k] not in (None, ""):
            t[k] = f[k]
    artist = str(t.get("artist") or "").strip(); title = str(t.get("title") or "").strip()
    album = str(t.get("album") or "").strip(); genre = str(t.get("genre") or "").strip()
    year = str(t.get("year") or "").strip()
    lines = [f"{artist or '?'} — {title or '?'}"]
    if album: lines.append(f"album: {album}{f' ({year})' if year else ''}")
    if not album and year: lines.append(f"year: {year}")
    if genre: lines.append(f"genre: {genre}")
    return "\n".join(lines)

ids = [12597, 14645, 12742]  # the three largest real movers (cos 0.853/0.940/0.920)
texts = [base_text(i) for i in ids]
for i, tx in zip(ids, texts):
    print(f"--- id {i} text:\n{tx}")
vecs = R.embed_texts(texts)
for i, v in zip(ids, vecs):
    v = np.asarray(v, dtype=np.float32)
    cn = float(np.dot(v, new[i]) / (np.linalg.norm(v) * np.linalg.norm(new[i])))
    co = float(np.dot(v, old[i]) / (np.linalg.norm(v) * np.linalg.norm(old[i])))
    print(f"id {i}: cos(embed(plain text), NEW) = {cn:.6f}   cos(embed(plain text), OLD) = {co:.6f}")
# 2026-12-28 run: 1.000000/0.852824 · 1.000000/0.939529 · 0.999999/0.919895
