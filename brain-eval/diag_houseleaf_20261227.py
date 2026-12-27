#!/usr/bin/env /usr/bin/python3
"""2026-12-27: leaf-02 (Ambient House 0.36->0.24) + leaf-12 (Deep House 0.72->0.52)
both dropped at the MOOD-INDEX level (main readings unchanged). Slot-level diff of
mood-index top-25 vs the 12-26 snapshot; name entrants/leavers + their bpm/genre.
Read-only; prints only."""
import json
import numpy as np
from scorecard import read_embeddings, load_tracks, QvecCache, _b64_to_vec

OLD = "/tmp/brain-snap-20261226"
NEW = "/tmp/brain-snap-20261227"
PROBES = [("v3-leaf-02", "Ambient House songs", "Ambient House"),
          ("v3-leaf-12", "play some Deep House", "Deep House")]
K = 25

qc = QvecCache()
tracks_new = load_tracks(f"{NEW}/library.json")
tracks_old = load_tracks(f"{OLD}/library.json")
def by_id(tracks):
    return {str(t.get("id")): t for t in tracks}
tn, to = by_id(tracks_new), by_id(tracks_old)

def tag(t):
    if not t: return "(not in library)"
    return f"{t.get('artist')} — {t.get('title')} · genre={t.get('genre')} · bpm={t.get('bpm')} · added={str(t.get('dateAdded'))[:10]}"

for snap_label, snap in (("OLD", OLD), ("NEW", NEW)):
    ids, vecs = read_embeddings(f"{snap}/mood-index.bin")
    print(f"{snap_label} mood-index: {len(ids)} vectors")

old_ids, old_vecs = read_embeddings(f"{OLD}/mood-index.bin")
new_ids, new_vecs = read_embeddings(f"{NEW}/mood-index.bin")

def topk(qv, ids, vecs, k=K):
    q = np.asarray(qv, dtype=np.float32)
    v = vecs / (np.linalg.norm(vecs, axis=1, keepdims=True) + 1e-9)
    s = v @ (q / (np.linalg.norm(q) + 1e-9))
    order = np.argsort(-s)[:k]
    return [str(ids[i]) for i in order]

for pid, query, leafname in PROBES:
    rec = qc.lookup(query)
    if rec is None:
        print(f"!! no frozen qvec for {query!r}"); continue
    qv = _b64_to_vec(rec["b64"] if isinstance(rec, dict) else rec)
    t_old = topk(qv, old_ids, old_vecs)
    t_new = topk(qv, new_ids, new_vecs)
    ent = [i for i in t_new if i not in t_old]
    left = [i for i in t_old if i not in t_new]
    print(f"\n=== {pid} {query!r} (leaf {leafname}) ===")
    print(f"overlap {len(set(t_old) & set(t_new))}/{K}; entrants {len(ent)}, leavers {len(left)}")
    for i in ent:
        t = tn.get(i)
        in_old_lib = i in to
        print(f"  IN  {i}: {tag(t)} | in 12-26 library: {in_old_lib}")
    for i in left:
        t = to.get(i) or tn.get(i)
        hit = (t or {}).get("genre") == leafname
        print(f"  OUT {i}: {tag(t)} | was-a-hit(leaf match)={hit}")
