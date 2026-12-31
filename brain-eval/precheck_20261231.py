# Night 2026-12-31 — standard precheck + vector diff vs the 12-30 anchor.
# Context: trainer ran clean 23:40 ET (meaning catch-up 1 track re-embedded,
# verify PASSED — second clean night after the 12-29 bad-magic; no new strike).
# Expectation: emb +0/-0/~1 changed (meaning class, main index only);
# mood-index.bin sha-identical to 12-30 (df22282c) so no mood diff needed.
import json, struct, sys
import numpy as np

OLD, NEW = "/tmp/brain-snap-20261230", "/tmp/brain-snap-20261231"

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
_, _, mood = read_raw(f"{NEW}/mood-index.bin")

lib = json.load(open(f"{NEW}/library.json"))
tracks = lib.get("tracks", lib) if isinstance(lib, dict) else lib
lib_ids = {int(t["id"]) for t in tracks}
print(f"library tracks: {len(lib_ids)}")

added = sorted(set(new) - set(old))
removed = sorted(set(old) - set(new))
changed = []
for tid in set(new) & set(old):
    a, b = old[tid], new[tid]
    if not np.array_equal(a, b):
        cos = float(np.dot(a, b) / (np.linalg.norm(a) * np.linalg.norm(b)))
        changed.append((tid, cos))
changed.sort(key=lambda x: x[1])
print(f"emb diff vs 12-30: +{len(added)} / -{len(removed)} / {len(changed)} changed")
byid = {int(t["id"]): t for t in tracks}
for tid, cos in changed:
    t = byid.get(tid, {})
    print(f"  id {tid} cos {cos:.4f}  {t.get('artist','?')} — {t.get('title','?')}")
if added: print("  added:", added[:20])
if removed: print("  removed:", removed[:20])

# mood completeness (standing zero-tolerance rule)
mood_orphans = sorted(set(mood) - lib_ids)
mood_missing = sorted(lib_ids - set(mood))
print(f"mood: orphans={len(mood_orphans)} missing={len(mood_missing)} (count {len(mood)})")
if mood_orphans[:10]: print("  mood orphan ids:", mood_orphans[:10])
if mood_missing[:10]: print("  mood missing ids:", mood_missing[:10])

emb_orphans = sorted(set(new) - lib_ids)
print(f"emb orphans: {len(emb_orphans)} (steady-benign reference: 233)")

# bpm-less effective (override-merged) — tracked stat
ov = json.load(open(f"{NEW}/metadata-overrides.json"))
def eff_bpm(t):
    f = (ov.get(str(int(t["id"]))) or {}).get("fields", {})
    v = f.get("bpm", t.get("bpm"))
    try: return float(v or 0)
    except Exception: return 0.0
raw = sum(1 for t in tracks if not (t.get("bpm") or 0))
eff = sum(1 for t in tracks if eff_bpm(t) <= 0)
print(f"bpm-less: raw={raw} effective={eff}")
