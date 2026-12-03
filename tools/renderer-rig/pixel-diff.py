#!/usr/bin/env python3
"""Pixel-by-pixel comparison of two rig screenshot folders.

    python3 tools/renderer-rig/pixel-diff.py <folderA> <folderB> [--out <diff-folder>]
    python3 tools/renderer-rig/pixel-diff.py --hash <folder>     (JSON: each picture's size and the
                                                               sha256 of its decoded RGB pixels)

For every PNG present in both folders: how many pixels differ (any channel by more than 2 of
255, so a resampling rounding is not a difference) and the bounding box of the differences.
With --out, writes a picture of each difference (differing pixels in red over a faded A).
Needs Pillow. Exit status 1 when any picture differs or is missing on one side.
"""
import sys
from pathlib import Path

from PIL import Image, ImageChops

args = sys.argv[1:]
if args[:1] == ['--hash'] and len(args) == 2:
    import hashlib
    import json
    folder = Path(args[1])
    manifest = {}
    for p in sorted(folder.glob('*.png')):
        im = Image.open(p).convert('RGB')
        manifest[p.name] = {'size': list(im.size), 'rgbSha256': hashlib.sha256(im.tobytes()).hexdigest()}
    print(json.dumps(manifest, indent=1))
    sys.exit(0)
out = None
if '--out' in args:
    i = args.index('--out')
    out = Path(args[i + 1])
    del args[i:i + 2]
if len(args) != 2:
    print(__doc__)
    sys.exit(2)
a_dir, b_dir = Path(args[0]), Path(args[1])
names = sorted({p.name for p in a_dir.glob('*.png')} | {p.name for p in b_dir.glob('*.png')})
TOL = 2
differs = 0
for name in names:
    pa, pb = a_dir / name, b_dir / name
    if not pa.exists() or not pb.exists():
        print(f'{name:40s} only in {"B" if not pa.exists() else "A"}')
        differs += 1
        continue
    a = Image.open(pa).convert('RGB')
    b = Image.open(pb).convert('RGB')
    if a.size != b.size:
        print(f'{name:40s} size differs {a.size} vs {b.size}')
        differs += 1
        continue
    diff = ImageChops.difference(a, b)
    # any channel over the tolerance
    r, g, bl = [c.point(lambda v: 255 if v > TOL else 0) for c in diff.split()]
    mask = ImageChops.lighter(ImageChops.lighter(r, g), bl)
    n = sum(mask.histogram()[1:])
    box = mask.getbbox()
    total = a.size[0] * a.size[1]
    if n:
        differs += 1
        print(f'{name:40s} {n:8d} px differ ({100 * n / total:.3f}%), box {box}')
        if out:
            out.mkdir(parents=True, exist_ok=True)
            faded = Image.blend(a, Image.new('RGB', a.size, (255, 255, 255)), 0.7)
            red = Image.new('RGB', a.size, (230, 0, 0))
            faded.paste(red, mask=mask)
            faded.save(out / name)
    else:
        print(f'{name:40s} identical')
print(f'\n{len(names)} pictures, {differs} differ')
sys.exit(1 if differs else 0)
