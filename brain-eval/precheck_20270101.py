# Night 2027-01-01 — standard precheck + vector diff vs the 12-31 anchor.
# Context: trainer ran clean 23:40–23:52 ET with a REAL enrichment run:
# +118 new adds enriched (library 15,756→15,874), purity gate ok
# (0.8747 vs 0.8747), mood-index nightly updated 118 vectors (15,874 total),
# embeddings.bin now 16,107 vectors. No fatal — no 4th strike.
# Expectation: emb +118/-0/~0 changed; mood +118/-0; library 15,874
# (laptop refreshed library.json + overrides at 02:15 ET after the trainer —
# if it added tracks, mood_missing == that new backlog, not a writer event).
import json, struct, sys
import numpy as np

OLD, NEW = "/tmp/brain-snap-20261231", "/tmp/brain-snap-20270101"

def read_raw(path):
    blob = open(path, "rb").read()
    assert blob[0:4] == b"EMBD", f"bad magic: {path}"
    ver = struct.unpack_from("<H", blob, 4)[0]
    dim = struct.unpack_from("<H", blob, 6)[0]
    count = struct.unpack_from("<I", blob, 8)[0]
    off, out = 12, {}
    for _ in range(count):
        tid = struct.unpack_from("<I", blob, off)[0]; off += 4
        out[tid] = np.frombuffer(blob[off:off + dim * 4], dtype=np.float32); off += dim * 4
    assert off == len(blob), f"trailing bytes: {path}"
    return ver, dim, out

for name in ("embeddings.bin", "mood-index.bin"):
    ver, dim, vecs = read_raw(f"{NEW}/{name}")
    print(f"{name}: EMBD v{ver} dim={dim} count={len(vecs)}")

_, _, new = read_raw(f"{NEW}/embeddings.bin")
_, _, old = read_raw(f"{OLD}/embeddings.bin")
_, _, mood_new = read_raw(f"{NEW}/mood-index.bin")
_, _, mood_old = read_raw(f"{OLD}/mood-index.bin")

lib = json.load(open(f"{NEW}/library.json"))
tracks = lib.get("tracks", lib) if isinstance(lib, dict) else lib
lib_ids = {int(t["id"]) for t in tracks}
print(f"library tracks: {len(lib_ids)}")

byid = {int(t["id"]): t for t in tracks}

def diff(label, old_v, new_v, show_changed=True):
    added = sorted(set(new_v) - set(old_v))
    removed = sorted(set(old_v) - set(new_v))
    changed = []
    for tid in set(new_v) & set(old_v):
        a, b = old_v[tid], new_v[tid]
        if not np.array_equal(a, b):
            cos = float(np.dot(a, b) / (np.linalg.norm(a) * np.linalg.norm(b)))
            changed.append((tid, cos))
    changed.sort(key=lambda x: x[1])
    print(f"{label} diff vs 12-31: +{len(added)} / -{len(removed)} / {len(changed)} changed")
    if show_changed:
        for tid, cos in changed[:25]:
            t = byid.get(tid, {})
            print(f"  id {tid} cos {cos:.4f}  {t.get('artist','?')} — {t.get('title','?')}")
        if len(changed) > 25: print(f"  ... {len(changed)-25} more changed")
    if added: print("  added (first 20):", added[:20], f"(all in lib: {all(a in lib_ids for a in added)})")
    if removed: print("  removed (first 20):", removed[:20])
    return added, removed, changed

diff("emb", old, new)
diff("mood", mood_old, mood_new)

# mood completeness (standing zero-tolerance rule; post-trainer adds excepted)
mood_orphans = sorted(set(mood_new) - lib_ids)
mood_missing = sorted(lib_ids - set(mood_new))
print(f"mood: orphans={len(mood_orphans)} missing={len(mood_missing)} (count {len(mood_new)})")
if mood_orphans[:10]: print("  mood orphan ids:", mood_orphans[:10])
if mood_missing[:10]: print("  mood missing ids:", mood_missing[:10])

emb_orphans = sorted(set(new) - lib_ids)
print(f"emb orphans: {len(emb_orphans)} (12-31 reference: 233; trainer reported 149 descriptor orphans)")

# bpm-less effective (override-merged) — tracked stat
ov = json.load(open(f"{NEW}/metadata-overrides.json"))
def eff_bpm(t):
    f = (ov.get(str(int(t["id"]))) or {}).get("fields", {})
    v = f.get("bpm", t.get("bpm"))
    try: return float(v or 0)
    except Exception: return 0.0
raw = sum(1 for t in tracks if not (t.get("bpm") or 0))
eff = sum(1 for t in tracks if eff_bpm(t) <= 0)
print(f"bpm-less: raw={raw} effective={eff} (12-31 reference: 270/169)")
