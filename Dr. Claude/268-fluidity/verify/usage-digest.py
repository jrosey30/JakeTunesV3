#!/usr/bin/env python3
"""The Fluidity numbers from homemini's usage log, per Mac, per hour the app ran.

    python3 -I usage-digest.py 2026-11-26 2026-12-02            # the baseline (before Fluidity)
    python3 -I usage-digest.py 2026-12-08 2026-12-14            # a week on the release candidate

The token is read from ~/.config/jaketunes/companion-token and handed to curl on stdin,
never on the command line. "Hours" is the count of memory.hour events: one per hour the
app was running on that Mac, so two weeks of different length compare fairly.
"""
import json, subprocess, sys
from pathlib import Path

DEVICES = ('macbook', 'workmini', 'homemini')
ROWS = [  # (label, kind or None for any, name)
    ('renderer long tasks', 'slow', 'renderer.long-task'),
    ('main thread held', 'slow', 'main.loop-held'),
    ('library save', 'action', 'ipc.save-library'),
    ('library save refused', 'error', 'ipc.save-library'),
    ('smart playlist open', 'screen', 'screen.smart'),
    ('cover lookups that failed', 'error', 'ipc.fetch-album-art'),
    ('iPod mount check, slow', 'slow', 'ipc.check-ipod-mounted'),
    ('CD check, slow', 'slow', 'ipc.check-cd-drive'),
    ('Top 1000 ties asks', 'action', 'ipc.top1000:ties'),
]


def digest(frm: str, to: str, device: str) -> dict:
    token = (Path.home() / '.config/jaketunes/companion-token').read_text().strip()
    cfg = f'header = "X-JakeTunes-Companion: {token}"\n'
    url = f'http://homemini:3000/api/usage-log/digest?from={frm}&to={to}&device={device}'
    out = subprocess.run(['curl', '-s', '-m', '120', '-K', '-', url], input=cfg, capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


def main() -> None:
    frm, to = sys.argv[1], sys.argv[2]
    for dev in DEVICES:
        d = digest(frm, to, dev)
        rows = d.get('byName', [])
        hours = sum(r['count'] for r in rows if r['name'] == 'memory.hour')
        builds = sorted({b['build'][:8] for b in d['totals']['byDevice'] if b['device'] == dev and b['app'] == 'desktop'})
        print(f'\n== {dev}  {frm} → {to}  app running {hours} h  builds {", ".join(builds) or "-"}')
        print(f'   {"":28} {"count":>6} {"per h":>6} {"p50 ms":>7} {"p95 ms":>7} {"max ms":>8}')
        for label, kind, name in ROWS:
            r = next((r for r in rows if r['name'] == name and (kind is None or r['kind'] == kind)), None)
            n = r['count'] if r else 0
            ms = (r or {}).get('ms') or {}
            per = f'{n / hours:.2f}' if hours else '-'
            print(f'   {label:28} {n:>6} {per:>6} {str(ms.get("p50", "-")):>7} {str(ms.get("p95", "-")):>7} {str(ms.get("max", "-")):>8}')


if __name__ == '__main__':
    main()
