#!/usr/bin/env python3
"""Which songs did he choose, and which discoveries did he come back to? (Brief 278)

A candidate that runs beside scripts/taste-engine.py and changes nothing: it reads, and writes only
<work>/intent/ (scores.json, report.json, report.md, events.jsonl, recommended.jsonl, status.json).
Nothing here is live. Homemini reads scores.json only behind a switch of its own.

  taste_intent.py                 rebuild everything from the kept records
  taste_intent.py --song 123      why that song stands where it does (writes nothing)
  taste_intent.py --song          the same, for the strongest song

THE rule: a song was chosen when `cause` is tap, queue-tap or replay, or `hand` is true. Tapping Play
on an album, a playlist or a mix chooses that, not its first song. A listen with no reason is unknown,
never a guess. ⚠️ TWINS of the rule: src/common/listening-context.ts here; in JakeTunesMobile
ListeningContext.swift and backend/src/util/listeningContext.ts.

Standard library only. numpy is used through the engine's own grading functions; without it a gate
says "cannot grade". Every path can be set: JT_TE_* as the engine, JT_TI_* for what only this reads.
"""
import argparse
import importlib.util
import json
import math
import os
import re
import sys
import time
from collections import Counter, defaultdict
from datetime import date, datetime, timezone
from functools import lru_cache
from zoneinfo import ZoneInfo

HOME = os.path.expanduser('~')
NY = ZoneInfo('America/New_York')
DAY_MS, HOUR_MS, MIN_MS = 86_400_000, 3_600_000, 60_000

CONFIG = {
    # What one action is worth. Only the strongest that applies counts.
    'w_star': 10, 'w_search': 8, 'w_replay': 7, 'w_playlist_add': 6, 'w_direct': 5, 'w_return': 5, 'w_auto_finish': 1,
    'w_single_skip': -.5, 'w_repeated_early_skips': -4,   # the first sitting he skips it in; each one after
    'skip_floor': -12,
    'w_reject': -10,             # and the song goes to the bottom, whatever else he did with it
    'return_gap_days': 90,       # away this long, then chosen = he came back
    'sitting_cap': 10,           # one sitting can say no more than this about a song
    'same_day': .4,              # a second sitting on the same day counts this much
    'auto_cap': 3,               # everything that played by itself, together
    'squash': 20,                # points -> -1..1: tanh(points / this)
    # What counts as heard.
    'heard_s': 30, 'heard_part': .5, 'late_part': .85, 'glance_s': 10,
    'burst_skips': 4, 'burst_gap_s': 30, 'sitting_gap_min': 30,
    # Fading, in days to half.
    'half_choice': 365, 'half_auto': 90, 'half_skip': 120,
    # Lately: the last 30 days against the 90 before.
    'recent_days': 30, 'prior_days': 90, 'recent_min_coverage': 60, 'w_recent': .3, 'recent_prior': 2,
    # A favourite he is tired of cools, and comes back with time or by his own hand.
    'favourite_points': 15, 'fatigue_skips': 2, 'fatigue_full': 3, 'fatigue_half': 14, 'w_fatigue': .5,
    # An artist is as strong as the number of different songs and albums he chose.
    'artist_half': 6, 'artist_albums': 3,
    # Reports. Under a floor the answer is "not enough yet".
    'windows': (7, 30, 90, 180), 'primary': 30, 'min_measured': 20, 'rediscovery_gap_days': 90, 'months_later_days': 90,
    'later_periods': 3, 'later_min_songs': 30, 'later_min_each': 10, 'min_known': 30, 'top_share': .2,
    'ranking_w': .15,            # ⚠️ TWIN: INTENT_W in JakeTunesMobile backend/src/util/tasteIntent.ts
    'added_slack_ms': HOUR_MS,   # a record from before the song came in belongs to another song
    'bulk_star_day': 60,         # more stars than this on one day is an import: the day means nothing
}
C = CONFIG
MODEL = 'intent-1'
CHOSEN = ('tap', 'queue-tap', 'replay')
AUTO = ('advance', 'next', 'shuffle')   # the app's pick; repeat and resume suggest nothing
CAUSES = CHOSEN + AUTO + ('previous', 'repeat', 'resume', 'unknown')
ACTS = ('star', 'unstar', 'add', 'remove', 'save', 'reject')
SOURCES = {'store': 'the Record Store', 'suggestions': 'a suggestion', 'weekly': 'the weekly list', 'mix': 'a mix', 'dj': 'a DJ set'}
UUID = re.compile(r'^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$')


def paths():
    e = os.environ.get
    ud = e('JT_TE_UD') or os.path.join(HOME, 'Library', 'Application Support', 'JakeTunes')
    work = e('JT_TE_WORK') or os.path.join(ud, 'taste-engine')
    library = e('JT_TE_LIBRARY') or os.path.join(HOME, 'JakeTunesState', 'library.json')
    local, out = os.path.dirname(library), os.path.join(work, 'intent')
    replicas = os.path.join(ud, 'replicas')
    ledgers = e('JT_TE_LEDGERS')
    return {
        'out': out, 'library': library, 'usage': e('JT_TI_USAGE_DIR') or os.path.join(local, 'usage-log'),
        'listens': e('JT_TI_LISTENS') or os.path.join(out, 'in', 'mobile-listening-log.jsonl'),
        'history': e('JT_TE_HISTORY') or os.path.join(ud, 'yir', 'listening-history.jsonl'),
        'mixes': e('JT_TE_MIXES') or os.path.join(local, 'mixes-cache.json'),
        'weekly': e('JT_TI_WEEKLY') or os.path.join(local, 'listen-more-weekly.json'),
        'store': e('JT_TI_STORE') or os.path.join(local, 'store-picks.json'),
        'today': os.path.join(e('JT_TE_STATE') or os.path.join(work, 'in'), 'taste-state.json'),
        'quiz': e('JT_TE_QUIZ') or os.path.join(local, 'top1000-answers.jsonl'),
        'ledgers': ledgers.split(':') if ledgers else [os.path.join(ud, 'taste-ledger.jsonl')] + [
            os.path.join(replicas, r, 'taste-ledger.jsonl') for r in (sorted(os.listdir(replicas)) if os.path.isdir(replicas) else [])],
    }


# ── small things ────────────────────────────────────────────────────────────

def to_ms(v):
    if isinstance(v, bool) or v is None or v == '':
        return None
    if isinstance(v, (int, float)):
        return float(v) if math.isfinite(v) else None
    s = str(v)
    try:
        if s.isdigit():
            return float(s)
        if len(s) == 10:
            return datetime.strptime(s, '%Y-%m-%d').replace(tzinfo=NY).timestamp() * 1000
        d = datetime.fromisoformat(s.replace('Z', '+00:00'))
        return (d if d.tzinfo else d.replace(tzinfo=timezone.utc)).timestamp() * 1000
    except (ValueError, OverflowError):
        return None


@lru_cache(maxsize=None)
def _day_of_hour(h):
    return datetime.fromtimestamp(h * 3600, NY).date().toordinal()


def day_of(ms):
    """The New York calendar day, as a number. Its clock only ever moves on the hour."""
    return _day_of_hour(int(ms // HOUR_MS))


def day_name(n):
    return None if n is None else date.fromordinal(n).isoformat()


def day_number(s):
    try:
        return date.fromisoformat(s).toordinal()
    except (TypeError, ValueError):
        return None


def iso(ms):
    return datetime.fromtimestamp(int(ms // 1000), timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def number(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) and v >= 0 else None


def song_id(v):
    """A library id, or None. Never raises: ids come from many hands."""
    if isinstance(v, bool) or not isinstance(v, (int, float, str)):
        return None
    if isinstance(v, float) and not v.is_integer():
        return None
    try:
        n = int(v)
    except (ValueError, OverflowError):
        return None
    return n if n >= 0 else None


def as_dict(v):
    return v if isinstance(v, dict) else {}


def as_list(v):
    return v if isinstance(v, list) else []


def squash(points):
    return round(math.tanh(points / C['squash']), 4)


def fade(age_days, half):
    return .5 ** (max(0, age_days) / half)


def deliberate(c):
    """Did he act to hear this? The one rule; anything not known is no."""
    return c.get('cause') in CHOSEN or c.get('hand') is True


def chose_song(c):
    """Did he choose THIS song? Play (or Play Next) on an album, a playlist or a mix is a choice of that.
    A song he queued himself is a choice the first time round, not when the queue repeats or resumes."""
    if c.get('cause') in ('queue-tap', 'replay'):
        return True
    by_hand = c.get('cause') == 'tap' or (c.get('hand') is True and c.get('cause') not in ('repeat', 'resume'))
    return by_hand and c.get('sel') in (None, 'song', 'queue')


def door_of(x, picks):
    """Which of the app's own lists this listen came from, or None: he found it himself, or nobody said.
    A tape is one only when the app made it (`ai-…`); his own dubs are his."""
    rec, sel_id = str(x.get('rec') or ''), str(x.get('selId') or '')
    if x.get('sel') == 'tape':
        return 'mix' if sel_id.startswith('ai-') else None
    if x.get('from') == 'dj':
        return 'dj'
    if x.get('sel') == 'mix':
        return 'mix'
    if x.get('from') == 'weekly' or sel_id in ('listen-more-weekly', 'jaketunes-listen-more-weekly') or rec.startswith('gem:'):   # Home's gems are that list
        return 'weekly'
    if x.get('from') in ('mix', 'suggestions', 'store'):
        return x['from']
    return 'store' if rec in picks else None


# ── reading (nothing here raises for a bad file; status.json names it) ──────

class Inputs:
    def __init__(self):
        self.state = {}

    def json(self, name, path, good):
        try:
            with open(path, encoding='utf-8') as f:
                doc = json.load(f)
            ok = good(doc)
        except FileNotFoundError:
            self.state[name] = {'state': 'missing'}
            return None
        except OSError as e:
            self.state[name] = {'state': 'unreadable', 'why': e.strerror or type(e).__name__}
            return None
        except (ValueError, RecursionError):
            ok = False
        self.state[name] = {'state': 'ok' if ok else 'damaged'}
        return doc if ok else None

    def lines(self, name, files, take):
        """Every line of `files` to take(row); False or an unreadable line is counted."""
        s = self.state[name] = {'state': 'missing', 'rows': 0, 'badLines': 0}
        for path in files:
            try:
                with open(path, encoding='utf-8', errors='replace') as f:
                    for line in f:
                        if not line.strip():
                            continue
                        try:
                            ok = take(line)
                        except (ValueError, RecursionError):
                            ok = False
                        s['rows' if ok is not False else 'badLines'] += 1
                if s['state'] == 'missing':
                    s['state'] = 'ok'
            except FileNotFoundError:
                continue
            except OSError as e:
                s.update(state='unreadable', why=e.strerror or type(e).__name__)
        return s


def row_of(line):
    row = json.loads(line)
    if not isinstance(row, dict):
        raise ValueError('not a record')
    return row


def record_of(e):
    """A context or an act as it is kept, or None when it cannot be trusted."""
    d, t = e.get('detail'), to_ms(e.get('t'))
    if not isinstance(d, dict) or t is None or not isinstance(e.get('t'), str) or song_id(d.get('id')) is None:
        return None
    d = {**d, 'id': song_id(d['id'])}
    if e.get('name') == 'listen.context':
        d['occ'] = str(d.get('occ')).lower()
        if not UUID.match(d['occ']):
            return None
        if d.get('cause') not in CAUSES:
            d['cause'] = 'unknown'
    elif d.get('act') not in ACTS:
        return None
    return {'t': e['t'], 'rx': e.get('rx') if to_ms(e.get('rx')) else e['t'], 'name': e['name'], 'device': str(e.get('device') or 'unknown'), 'detail': d}


def read_records(p, inputs):
    """What was kept before, today's usage log, and the context on the phone's listens: one record per
    playback, the fullest one. Returns (records, lines of our own file that could not be read)."""
    kept, torn = {}, []

    def keep(rec):
        d = rec['detail']
        key = d['occ'] if rec['name'] == 'listen.context' else (rec['t'], rec['device'], d['act'], d['id'], d.get('undo') is True)
        full = lambda r: (sum(1 for v in r['detail'].values() if v not in (None, 'unknown')), json.dumps(r, sort_keys=True))
        old = kept.get(key)
        if old is None:
            kept[key] = rec
            return
        best = max(old, rec, key=full)
        kept[key] = {**best, 'rx': min(old['rx'], rec['rx'], key=to_ms)}   # known since the first copy came

    def own(line):
        try:
            rec = record_of(row_of(line))
        except (ValueError, KeyError, RecursionError):
            rec = None
        if rec is None:
            torn.append(line.rstrip('\n'))
            return False
        keep(rec)

    def usage(line):
        if '"listen.' not in line:                 # most of the log; only look whether it is whole
            s = line.strip()
            return None if s.startswith('{') and s.endswith('}') else False
        e = row_of(line)
        if e.get('name') not in ('listen.context', 'listen.act'):
            return None
        if e['name'] == 'listen.act' and isinstance(as_dict(e.get('detail')).get('id'), str) and song_id(e['detail']['id']) is None:
            return None                            # a record in the store, not a song of his
        rec = record_of(e)
        if rec is None:
            return False
        keep(rec)

    def listen(line):
        r = row_of(line)
        if not isinstance(r.get('ctx'), dict):
            return None
        ts = to_ms(r.get('ts'))
        if ts is None:
            return False
        c = dict(r['ctx'])
        rec = record_of({'t': iso(ts - (number(c.get('heard')) or 0) * 1000), 'rx': r['ts'], 'name': 'listen.context', 'device': 'iphone', 'detail': c})
        if rec is None:
            return False
        keep(rec)

    inputs.lines('kept', [os.path.join(p['out'], 'events.jsonl')], own)
    try:
        days = sorted(os.path.join(p['usage'], f) for f in os.listdir(p['usage']) if re.match(r'^\d{4}-\d\d-\d\d\.jsonl$', f))
    except OSError:
        days = []
    inputs.lines('usage', days, usage)
    inputs.lines('listens', [p['listens']], listen)
    rows = sorted(kept.values(), key=lambda r: (to_ms(r['t']), json.dumps(r, sort_keys=True)))
    return rows, torn


def read_library(p, inputs):
    doc = inputs.json('library', p['library'], lambda d: isinstance(d, list) or isinstance(as_dict(d).get('tracks'), list))
    if doc is None:
        return None
    rows = [t for t in (doc if isinstance(doc, list) else doc['tracks']) if isinstance(t, dict)]
    per_day = Counter(day_of(ms) for ms in (to_ms(t.get('starredAt')) for t in rows) if ms)
    lib = {}
    for t in rows:
        i = song_id(t.get('id'))
        if i is None:
            continue
        try:
            star = float(t.get('rating') or 0) > 0
            plays = int(float(t.get('playCount') or 0))
        except (TypeError, ValueError):
            star, plays = False, 0
        at, artist = to_ms(t.get('starredAt')), str(t.get('albumArtist') or t.get('artist') or '?').strip()
        lib[i] = {'id': i, 'title': str(t.get('title') or '?'), 'by': str(t.get('artist') or artist), 'artist': artist, 'album': str(t.get('album') or '?').strip(),
                  'albumKey': (artist + ' ::: ' + str(t.get('album') or '?')).strip().lower(), 'star': star, 'plays': plays,
                  'starredAt': at if star and at and per_day[day_of(at)] <= C['bulk_star_day'] else None,
                  'added': to_ms(t.get('dateAdded')), 'dur': (number(t.get('duration')) or 0) / 1000}
    inputs.state['library']['rows'] = len(lib)
    return lib


def read_history(p, lib, inputs):
    """Every play and skip the logs hold: [(ms, id, kind)], and how many name no song in the library."""
    rows, lost = [], [0]

    def take(line):
        e = row_of(line)
        ts, i = to_ms(e.get('ts')) if isinstance(e.get('ts'), str) else None, song_id(e.get('trackId'))
        if ts is None:
            return False
        if e.get('kind') in ('play', 'skip'):
            if i in lib:
                rows.append((ts, i, e['kind']))
            else:
                lost[0] += 1
    inputs.lines('history', [p['history']], take)
    return sorted(rows), lost[0]


def read_ledger(p, inputs):
    rows = {}

    def take(line):
        r = row_of(line)
        if to_ms(r.get('ts')) is None or not isinstance(r.get('key'), dict):
            return False
        rows[json.dumps([r['ts'], r.get('surface'), r.get('verdict'), r['key']], sort_keys=True)] = r
    inputs.lines('ledgers', p['ledgers'], take)
    return [rows[k] for k in sorted(rows)]


# ── what is known: the listens, each with its sitting ───────────────────────

class World:
    def __init__(self, lib, records, history, now):
        self.lib, self.history = lib, history
        self.before_added = 0
        self.listens, self.acts = [], []
        for r in records:
            d, t = r['detail'], to_ms(r['t'])
            song = lib.get(d['id'])
            if song is None or t > now + HOUR_MS:      # gone, or a clock that was wrong
                continue
            if song['added'] and t < song['added'] - C['added_slack_ms']:
                self.before_added += 1
                continue
            (self.listens if r['name'] == 'listen.context' else self.acts).append(
                {**d, 't': t, 'rx': max(t, to_ms(r['rx'])), 'device': r['device'], 'day': day_of(t)})
        by_device = defaultdict(list)
        for x in self.listens:
            by_device[x['device']].append(x)
        for device, xs in by_device.items():
            self._sittings(device, xs)
            self._bursts(xs)
        for x in self.listens:
            self._judge(x)
        self.coverage = min((x['day'] for x in self.listens), default=None)
        self.of = defaultdict(list)          # listens with a reason, by song
        for x in self.listens:
            self.of[x['id']].append(x)
        self.acts_of = defaultdict(list)
        for a in self.acts:
            self.acts_of[a['id']].append(a)
        self.rows_of = defaultdict(list)     # the logs' plays and skips, by song
        for ts, i, kind in history:
            self.rows_of[i].append((ts, kind))

    @staticmethod
    def _sittings(device, xs):
        name, last = None, None
        for x in xs:
            if last is None or x['t'] - last > C['sitting_gap_min'] * MIN_MS:
                name = f'{device}@{int(x["t"])}'
            x['sitting'] = f'{device}:{x["run"]}' if isinstance(x.get('run'), str) and x['run'] else name
            last = x['t'] + (number(x.get('heard')) or 0) * 1000

    @staticmethod
    def _bursts(xs):
        """Skipping fast through song after song is looking for something, not a verdict on each."""
        def close(run):
            if len(run) >= C['burst_skips']:
                for x in run:
                    x['burst'] = True
        run = []
        for x in xs:
            if x.get('end') != 'skip':
                close(run)
                run = []
                continue
            if run and x['t'] - run[-1]['t'] > C['burst_gap_s'] * 1000:
                close(run)
                run = []
            run.append(x)
        close(run)

    def _judge(self, x):
        """What this listen says: chosen, by itself to the end, skipped early, or nothing."""
        dur = number(x.get('dur')) or self.lib[x['id']]['dur']
        heard = number(x.get('heard'))
        if heard is None and x.get('end') == 'finished' and not x.get('seek'):
            heard = dur
        x['heardS'] = heard or 0
        x['part'] = part = x['heardS'] / dur if dur else 0
        x['enough'] = x['heardS'] >= C['heard_s'] or part >= C['heard_part']
        failed = x.get('end') == 'failed'
        x['chose'] = chose_song(x) and x['enough'] and not failed
        served = not chose_song(x) and (x['cause'] in AUTO or x['cause'] == 'tap')   # the app's pick, or an album's
        x['auto'] = served and x.get('end') == 'finished' and part >= C['late_part']
        x['skip'] = (served and x.get('end') == 'skip' and not x.get('burst')
                     and C['glance_s'] <= x['heardS'] and part < C['late_part'])


def standing(acts, song, at):
    """What of his stars, adds and rejections still stands at `at`, with undo taken back."""
    star = song['star'] and (song['starredAt'] is None or song['starredAt'] < at)
    star_day = day_of(song['starredAt']) if star and song['starredAt'] else None
    said, first_star, adds, removed, rejects, restamped = None, None, [], [], [], False
    for a in acts:
        if a['t'] >= at or a['rx'] >= at:
            continue
        undo, act = a.get('undo') is True, a['act']
        if act in ('star', 'unstar'):
            said = (act == 'star') != undo
            if act == 'star' and not undo:
                first_star = first_star or a['day']
            restamped = restamped or (act == 'unstar' and undo)
            if not said:
                first_star = None if act == 'star' else first_star
        elif act == 'add':
            if undo:
                adds = adds[:-1]
            else:
                adds.append(a)
        elif act == 'remove':
            # Which playlist is not said: one removal takes back one add.
            if undo:
                adds, removed = adds + removed[-1:], removed[:-1]
            else:
                adds, removed = adds[:-1], removed + adds[-1:]
        elif act == 'reject' and a.get('from') != 'suggestions':   # a no to one playlist is only that
            rejects = rejects[:-1] if undo else rejects + [a]
    if said is not None:
        star = said
        star_day = first_star or (None if restamped else star_day)
    return {'star': star, 'starDay': star_day if star else None, 'adds': adds, 'rejected': bool(rejects)}


def reason(x, last):
    """(weight, words): the strongest reason that applies to a song he chose."""
    away = x['day'] - day_of(last) if last else 0
    best = max([(C['w_direct'], 0, 'put it on yourself')]
               + ([(C['w_return'], 1, f'chose it again, back after {away} days')] if away >= C['return_gap_days'] else [])
               + ([(C['w_replay'], 2, 'played it again on purpose')] if x['cause'] == 'replay' else [])
               + ([(C['w_search'], 3, 'found it by searching and played it')] if x.get('from') == 'search' else []))
    return best[0], best[2]


def learn(w, at):
    """Every song with evidence from before `at`, using only what had arrived by then."""
    today, out = day_of(at), {}
    covered = today - w.coverage if w.coverage is not None else 0
    ids = set(w.of) | set(w.acts_of) | {i for i, s in w.lib.items() if s['star']}
    for i in sorted(ids):
        song, xs = w.lib[i], [x for x in w.of.get(i, ()) if x['t'] < at and x['rx'] < at]
        st = standing(w.acts_of.get(i, ()), song, at)
        notes, sittings, chosen_in, chosen_days, last_chosen = [], defaultdict(list), set(), set(), None
        floor = (song['added'] or 0) - C['added_slack_ms']
        plays = sorted([ts for ts, kind in w.rows_of.get(i, ()) if kind == 'play' and floor <= ts < at] + [x['t'] for x in xs if x['enough']])
        for x in xs:
            if not x['chose']:
                continue
            last = max((t for t in plays if t < x['t'] - HOUR_MS), default=None)
            weight, words = reason(x, last)
            sittings[(x['day'], x['sitting'])].append(weight)
            chosen_in.add(x['sitting'])
            chosen_days.add(x['day'])
            last_chosen = max(last_chosen or 0, x['t'])
            notes.append((x['day'], words, weight))
        for a in st['adds']:
            sittings[(a['day'], 'add')].append(C['w_playlist_add'])
            notes.append((a['day'], 'added it to a playlist', C['w_playlist_add']))
        days = defaultdict(list)
        for (day, _), weights in sittings.items():
            days[day].append(min(C['sitting_cap'], sum(weights)))
        worth = {day: sum(v * (1 if n == 0 else C['same_day']) for n, v in enumerate(sorted(vs, reverse=True))) for day, vs in days.items()}
        choices = sum(worth.values())
        choices_now = sum(v * fade(today - day, C['half_choice']) for day, v in sorted(worth.items()))
        autos = [x for x in xs if x['auto']]
        auto = min(C['auto_cap'], sum(C['w_auto_finish'] * fade(today - x['day'], C['half_auto']) for x in autos))
        skips = {}
        for x in xs:
            if x['skip'] and x['sitting'] not in chosen_in:
                skips.setdefault(x['sitting'], x)
        skips = sorted(skips.values(), key=lambda x: x['t'])
        no = max(C['skip_floor'], sum((C['w_repeated_early_skips'] if n else C['w_single_skip']) * fade(today - x['day'], C['half_skip']) for n, x in enumerate(skips)))
        if not (st['star'] or worth or autos or skips or st['rejected']):
            continue
        star = C['w_star'] if st['star'] else 0
        points = star + choices_now + auto + no
        lasting = math.tanh(points / C['squash'])
        favourite = bool(star) or choices_now >= C['favourite_points']
        # Lately, against his own usual.
        recent = None
        if covered >= C['recent_min_coverage']:
            a = sum(1 for d in chosen_days if today - d < C['recent_days'])
            b = sum(1 for d in chosen_days if C['recent_days'] <= today - d < C['recent_days'] + C['prior_days'])
            b *= C['recent_days'] / min(C['prior_days'], covered - C['recent_days'])
            if a or b:
                recent = (a - b) / (a + b + C['recent_prior'])
        tired = [x for x in skips if x['t'] > (last_chosen or 0) and today - x['day'] < C['recent_days']]
        fatigue = 0
        if favourite and len(tired) >= C['fatigue_skips']:
            fatigue = min(1, len(tired) / C['fatigue_full']) * fade(today - tired[-1]['day'], C['fatigue_half'])
        # What homemini would use: only what today's score cannot see. It has the stars and the plays.
        new = math.tanh((choices_now + no) / C['squash'])
        adj = -1 if st['rejected'] else max(-1, min(1, new + C['w_recent'] * (recent or 0) - C['w_fatigue'] * fatigue))
        if star:
            notes.append((st['starDay'], 'starred it', C['w_star']))
        if autos:
            notes.append((autos[-1]['day'], f'played by itself to the end {len(autos)} time{"s" * (len(autos) != 1)}', round(auto, 1)))
        if skips:
            notes.append((skips[-1]['day'], f'skipped early in {len(skips)} sitting{"s" * (len(skips) != 1)}', round(no, 1)))
        if st['rejected']:
            notes.append((None, 'said no to it', C['w_reject']))
        notes.sort(key=lambda n: (-abs(n[2]), -(n[0] or 0), n[1]))
        out[i] = {'id': i, 'title': song['title'], 'artist': song['by'], 'adj': round(adj, 4), 'lasting': round(lasting, 4),
                  'recent': None if recent is None else round(recent, 4), 'fatigue': round(fatigue, 4), 'favourite': favourite,
                  'star': star, 'starredOn': day_name(st['starDay']), 'choices': round(choices, 2), 'daysChosen': len(chosen_days),
                  'lastChosen': day_name(max(chosen_days)) if chosen_days else None, 'automatic': len(autos), 'skipSittings': len(skips),
                  'rejected': st['rejected'], 'evidence': [{'day': day_name(d), 'what': what, 'weight': v} for d, what, v in notes[:12]],
                  '_pos': max(0, star + choices_now + auto), '_tired': len(tired)}
    return out


def artists_of(w, songs):
    """Two favourite songs say little about an artist; many songs over several albums say a lot."""
    groups = defaultdict(list)
    for i, s in songs.items():
        key = w.lib[i]['artist'].lower()
        if key not in ('', 'various artists', 'unknown artist'):   # a label, not somebody
            groups[key].append((w.lib[i], s))
    plays = Counter()
    for t in w.lib.values():
        plays[t['artist'].lower()] += t['plays']
    out = []
    for key, rows in groups.items():
        total = sum(math.tanh(s['_pos'] / C['squash']) for _, s in rows)
        chosen = [(t, s) for t, s in rows if s['daysChosen'] or s['star']]
        albums = len({t['albumKey'] for t, _ in chosen})
        strength = total / (total + C['artist_half']) * (.5 + .5 * min(1, albums / C['artist_albums']))
        out.append({'artist': rows[0][0]['artist'], 'strength': round(strength, 4), 'songsChosen': len(chosen), 'albumsChosen': albums, 'plays': plays[key]})
    return sorted(out, key=lambda a: (-a['strength'], a['artist'].lower()))


def session_of(w, now):
    """This sitting, on each device apart. Reported, never part of a score."""
    devices, transitions = {}, []
    latest = {}
    for x in w.listens:
        if x['t'] <= now:
            latest[x['device']] = x
    for device, last in sorted(latest.items()):
        xs = [x for x in w.listens if x['sitting'] == last['sitting']]
        chosen = [x for x in xs if x['chose']]
        ended = last['t'] + last['heardS'] * 1000
        devices[device] = {'active': now - ended <= C['sitting_gap_min'] * MIN_MS, 'last': iso(ended), 'chosen': list(dict.fromkeys(x['id'] for x in chosen)),
                           'byItself': sum(1 for x in xs if x['auto']), 'skipped': sum(1 for x in xs if x['skip'])}
        # Only his own next choice says two songs go together; an album's or a shuffle's order does not.
        transitions += [{'device': device, 'after': x['prev'], 'chose': x['id']} for x in chosen if song_id(x.get('prev')) is not None and x['prev'] != x['id']]
    return {'devices': devices, 'transitions': transitions}


# ── what was put in front of him ────────────────────────────────────────────

def recommendations(p, w, inputs, ledger):
    """The first day each song was shown, by where, and the day he took it from there (`took`: saved from the
    store, a suggestion added). Kept in our own file: the caches forget in two weeks."""
    rows, store = {}, {'stocked': 0, 'saves': set(), 'linked': set(), 'turnedDown': 0}
    order = lambda r: (r['day'], json.dumps({k: v for k, v in r.items() if k != 'took'}, sort_keys=True))

    def show(i, surface, day, kind='song', added=None, took=None, **more):
        i = song_id(i)
        if i is None or day is None or (i not in w.lib and added is None):
            return
        added = added if added is not None else (w.lib[i]['added'] or 0)
        r = {'id': i, 'surface': surface, 'kind': kind, 'day': day_name(day), 'added': added, **more}
        key = (i, surface, kind, added)
        old = rows.get(key)
        days = [d for d in ((old or {}).get('took'), day_name(took)) if d]
        rows[key] = {**(r if old is None or order(r) < order(old) else old), **({'took': min(days)} if days else {})}

    def own(line):
        r = row_of(line)
        if r.get('surface') not in SOURCES or day_number(r.get('day')) is None or number(r.get('added')) is None or song_id(r.get('id')) is None:
            return False
        show(r['id'], r['surface'], day_number(r['day']), r.get('kind') or 'song', r['added'], day_number(r.get('took')), **({'rec': r['rec']} if r.get('rec') else {}))
    inputs.lines('recommended', [os.path.join(p['out'], 'recommended.jsonl')], own)

    doc = inputs.json('mixes', p['mixes'], lambda d: isinstance(d, dict)) or {}
    for h in as_list(doc.get('servedHistory')):
        for i in as_list(as_dict(h).get('ids')):
            show(i, 'mix', day_number(as_dict(h).get('date')))
    for m in as_list(doc.get('mixes')):
        for t in as_list(as_dict(m).get('tracks')):
            show(t.get('id') if isinstance(t, dict) else t, 'mix', day_number(doc.get('date')))
    doc = inputs.json('weekly', p['weekly'], lambda d: isinstance(d, dict)) or {}
    made = to_ms(doc.get('generatedAt'))
    for e in as_list(doc.get('entries')):
        show(as_dict(e).get('id'), 'weekly', day_of(made) if made else day_number(doc.get('week')))
    for r in ledger:
        if r.get('surface') == 'strip' and r.get('verdict') in ('shown', 'accept', 'pass', 'refresh', 'reject'):
            day = day_of(to_ms(r['ts']))
            show(r['key'].get('trackId'), 'suggestions', day, took=day if r['verdict'] == 'accept' else None)
    for a in w.acts:
        if a['act'] == 'add' and a.get('from') == 'suggestions' and not a.get('undo'):
            show(a['id'], 'suggestions', a['day'], took=a['day'])

    # The store: only a link the store itself made, or the record's own id on the listen. Never by name.
    doc = inputs.json('store', p['store'], lambda d: isinstance(d, dict) and isinstance(d.get('batches'), dict)) or {}
    picks = {}
    for b in as_dict(doc.get('batches')).values():
        for r in as_list(as_dict(b).get('records')) + as_list(as_dict(b).get('picks')):
            if isinstance(r, dict) and isinstance(r.get('id'), str):
                picks.setdefault(r['id'], 'album' if r.get('type') == 'album' else 'song')
    store.update(stocked=len(picks), turnedDown=len(as_dict(doc.get('notForMe'))))
    albums = set()
    for pid, s in sorted(as_dict(doc.get('saves')).items()):
        at, i = to_ms(as_dict(s).get('at')), song_id(as_dict(s).get('song'))
        store['saves'].add(pid)
        if at and i in w.lib:
            kind = picks.get(pid) or ('album' if pid.startswith('album:') else 'song')
            store['linked'].add(pid)
            show(i, 'store', day_of(at), kind, took=day_of(at), rec=pid)
            if kind == 'album':
                albums.add(w.lib[i]['albumKey'])
    for x in w.listens:
        x['door'] = door_of(x, picks)
        if x['door'] and x['door'] != 'store':
            show(x['id'], x['door'], x['day'])
        elif x['door']:
            pid = x.get('rec') if x.get('rec') in picks else None
            if pid:
                store['linked'].add(pid)
            album = picks.get(pid) == 'album' or w.lib[x['id']]['albumKey'] in albums
            show(x['id'], 'store', x['day'], 'album' if album else 'song', **({'rec': pid} if pid else {}))
    return sorted(rows.values(), key=lambda r: (r['day'], r['surface'], r['id'], r['kind'], r['added'])), store


# ── did he come back to it? ─────────────────────────────────────────────────

def heard_of(w, i):
    """Every time he heard this song, once each: with its reason, or from a log that has none."""
    known = [{'t': x['t'], 'day': x['day'], 'sitting': x['sitting'], 'chose': x['chose'], 'unknown': x['cause'] == 'unknown', 'door': x.get('door'),
              'album': x.get('sel') == 'album' and bool(x.get('pick'))} for x in w.of.get(i, ()) if x['enough'] and x.get('end') != 'failed']
    spans = [(x['t'] - 2 * MIN_MS, x['t'] + (max(x['heardS'], w.lib[i]['dur']) + 600) * 1000) for x in w.of.get(i, ())]
    floor = (w.lib[i]['added'] or 0) - C['added_slack_ms']
    legacy = [{'t': ts, 'day': day_of(ts), 'sitting': f'log@{int(ts)}', 'chose': False, 'unknown': True, 'album': False, 'door': None}
              for ts, kind in w.rows_of.get(i, ()) if kind == 'play' and ts >= floor and not any(a <= ts <= b for a, b in spans)]
    return sorted(known + legacy, key=lambda h: (h['t'], h['sitting']))


def had_before(w, i, shown, heard):
    """'new', 'rediscovery', 'rotation', or 'unsure' when plays exist that no log can date."""
    rows = w.rows_of.get(i, ())     # by name, so a copy he had before a delete counts too
    earlier = [day_of(ts) for ts, _ in rows if day_of(ts) < shown] + [h['day'] for h in heard if h['day'] < shown]
    if earlier:
        return 'rediscovery' if shown - max(earlier) >= C['rediscovery_gap_days'] else 'rotation'
    dated = max(sum(1 for _, kind in rows if kind == 'play'), len(heard))
    return 'unsure' if w.lib[i]['plays'] > dated else 'new'


def introduced(shows, first):
    """Which of the lists that had it gets the credit: the one he first heard it from, or one he took it
    from before that. Being on a list he never opened is not an introduction. One source, or None."""
    here = [s for s in shows if s[2] == first['door'] and s[0] <= first['day']]
    took = [(s[3], s[1], s) for s in shows if s[3] is not None and s[3] <= first['day']]
    return here[0] if here else min(took)[2] if took else None


class Returns:
    """Of the ones he heard and whose window is over: how many he chose again, in a later sitting."""

    def __init__(self, today):
        self.today = today
        self.n = {k: Counter() for k in C['windows']}

    def add(self, heard, first, chose):
        later = [h for h in heard if h['sitting'] != first['sitting'] and h['t'] - first['t'] >= C['sitting_gap_min'] * MIN_MS]
        again = [h for h in later if chose(h)]
        for k, n in self.n.items():
            if self.today - first['day'] <= k:
                n['tooYoung'] += 1
                continue
            n['measured'] += 1
            if any(h['day'] - first['day'] <= k for h in again):
                n['chose'] += 1
            elif any(h['unknown'] and h['day'] - first['day'] <= k for h in later):
                n['unknown'] += 1
        return again

    def report(self):
        out = {}
        for k, n in self.n.items():
            enough = n['measured'] >= C['min_measured']
            share = round(n['chose'] / n['measured'], 4) if enough else None
            out[str(k)] = {'measured': n['measured'], 'chose': n['chose'], 'unknown': n['unknown'], 'tooYoung': n['tooYoung'], 'share': share,
                           'says': f'{round(share * 100)}%' if enough else 'not enough yet'}
        return out


def discoveries(w, rows, store, ledger, songs, now):
    today = day_of(now)
    per = {s: Counter() for s in SOURCES}
    groups = {k: {'returns': Returns(today), 'cameBack': [], 'beforeCapture': 0} for k in ('new', 'rediscovery')}
    counts, by_song, albums = Counter(), defaultdict(list), {}
    for r in rows:
        song = w.lib.get(r['id'])
        shown = day_number(r['day'])
        if song is None or (song['added'] and shown < day_of(song['added'] - C['added_slack_ms'])):
            continue                                       # gone, or shown when the id was another song
        if r['kind'] == 'album':
            old = albums.get(song['albumKey'])
            took = [d for d in (old and old[2], day_number(r.get('took'))) if d]
            albums[song['albumKey']] = (min(shown, old[0]) if old else shown, r['surface'], min(took, default=None))
        else:
            by_song[r['id']].append((shown, list(SOURCES).index(r['surface']), r['surface'], day_number(r.get('took'))))
    kept = {r['id']: day_number(r['day']) for r in rows if r['surface'] == 'store' and r.get('rec') in store['saves']}
    for i, shows in sorted(by_song.items()):
        shows.sort()
        shown = shows[0][0]
        for s in shows:
            per[s[2]]['shown'] += 1
        heard = heard_of(w, i)
        first = next((h for h in heard if h['day'] >= shown), None)
        if first is None:
            continue
        by = introduced(shows, first)
        source = by and by[2]
        if source:
            per[source]['heard'] += 1
        kind = had_before(w, i, shown, heard)
        counts[kind] += 1
        g = groups.get(kind)
        if g is None:
            continue
        if w.coverage is None or first['day'] < w.coverage:
            g['beforeCapture'] += 1
            continue
        if source is None:
            counts['firstHeardUnknown' if first['unknown'] else 'foundHimself'] += 1
            continue
        again = g['returns'].add(heard, first, lambda h: h['chose'])
        if kind == 'new' and today - first['day'] > C['primary']:
            per[source]['measured30'] += 1
            per[source]['chose30'] += any(h['day'] - first['day'] <= C['primary'] for h in again)
        if again:
            song, back = w.lib[i], again[0]
            saves = [a['day'] for a in w.acts_of.get(i, ()) if a['act'] in ('add', 'save') and not a.get('undo') and a['day'] >= shown]
            saves += [kept[i]] if i in kept else []
            star = as_dict(songs.get(i)).get('starredOn')
            g['cameBack'].append({
                'id': i, 'title': song['title'], 'artist': song['by'], 'source': source,
                'alsoShownBy': list(dict.fromkeys(s for d, _, s, _ in shows if s != source and d <= back['day'])),
                'firstShown': day_name(by[0]), 'firstHeard': day_name(first['day']), 'chosenAgain': day_name(back['day']),
                'daysChosenSince': len({h['day'] for h in again}), 'saved': day_name(min(saves)) if saves else None,
                'starred': star if star and star >= day_name(shown) else None,
                'stillChosenMonthsLater': any(h['day'] - first['day'] >= C['months_later_days'] for h in again)})

    # Whole records, apart.
    by_album = defaultdict(list)
    for i, t in w.lib.items():
        by_album[t['albumKey']].append(i)
    album_returns, album_names = Returns(today), []
    for key, (shown, source, took) in sorted(albums.items()):
        heard = sorted((h for i in by_album[key] for h in heard_of(w, i)), key=lambda h: (h['t'], h['sitting']))
        first = next((h for h in heard if h['day'] >= shown), None)
        new = all(had_before(w, i, shown, heard_of(w, i)) == 'new' for i in by_album[key])
        if first is None or not new or w.coverage is None or first['day'] < w.coverage or not introduced([(shown, 0, source, took)], first):
            continue
        again = album_returns.add(heard, first, lambda h: h['chose'] or h['album'])
        if again:
            t = w.lib[by_album[key][0]]
            album_names.append({'album': t['album'], 'artist': t['artist'], 'source': source, 'firstHeard': day_name(first['day']), 'chosenAgain': day_name(again[0]['day'])})
    picked = defaultdict(set)
    for x in w.listens:
        if x.get('sel') == 'album' and x.get('pick') and x['enough']:
            picked[w.lib[x['id']]['albumKey']].add(str(x['pick']))
    chosen = [{'album': w.lib[by_album[k][0]]['album'], 'artist': w.lib[by_album[k][0]]['artist'], 'times': len(v)} for k, v in picked.items()]

    def shut(g):
        return {'returns': g['returns'].report(), 'beforeCapture': g['beforeCapture'],
                'cameBack': sorted(g['cameBack'], key=lambda s: (s['chosenAgain'], s['id']), reverse=True)}
    source = {s: {'shown': n['shown'], 'heard': n['heard'], 'measured30': n['measured30'], 'chose30': n['chose30'],
                  'says': f"{round(100 * n['chose30'] / n['measured30'])}%" if n['measured30'] >= C['min_measured'] else 'not enough yet'} for s, n in per.items()}
    source['store'].update(stocked=store['stocked'], saved=len(store['saves']), turnedDown=store['turnedDown'], notLinked=store['stocked'] - len(store['linked']))
    source['suggestions']['turnedDown'] = sum(1 for r in ledger if r.get('surface') == 'strip' and r.get('verdict') == 'reject')
    return {'discovery': {**shut(groups['new']), 'unsureIfNew': counts['unsure']}, 'rediscovery': shut(groups['rediscovery']),
            'alreadyInRotation': counts['rotation'], 'foundHimself': counts['foundHimself'], 'firstHeardUnknown': counts['firstHeardUnknown'], 'bySource': source,
            'albums': {'returns': album_returns.report(), 'cameBack': album_names,
                       'chosen': sorted(chosen, key=lambda a: (-a['times'], a['artist'].lower(), a['album'].lower()))[:50]}}


# ── is it any better? ───────────────────────────────────────────────────────

def load_engine():
    """The engine's own grading functions, by path. Needs numpy. Never its main, its writers or its decision."""
    sys.dont_write_bytecode = True
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'taste-engine.py')
    spec = importlib.util.spec_from_file_location('taste_engine', path)
    te = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(te)
    return te


def auc(score, yes):
    """How often a song he chose ranks above one he did not. A tie is half."""
    rows = sorted(zip(score, yes))
    pos = sum(yes)
    neg = len(yes) - pos
    if not pos or not neg:
        return None
    won = below = n = 0
    while n < len(rows):
        m = n
        while m < len(rows) and rows[m][0] == rows[n][0]:
            m += 1
        p = sum(1 for r in rows[n:m] if r[1])
        q = m - n - p
        won += p * (below + q / 2)
        below += q
        n = m
    return round(won / (pos * neg), 4)


class Judge:
    """Everything graded here is frozen at a moment, then compared with what came after it."""

    def __init__(self, p, w, history, ledger, now):
        self.p, self.w, self.history, self.ledger, self.now = p, w, history, ledger, now
        self.te = self.lib = None
        self.why = ''
        self._learned = {}
        try:
            self.te = load_engine()
            self.lib = self.te.load_library(p['library'])
        except (Exception, SystemExit) as e:   # noqa: BLE001 — no numpy, or an engine that will not load: nothing is graded
            self.te, self.why = None, f'the grading tools did not load ({type(e).__name__}: {e})'[:200]

    def learned(self, at):
        if at not in self._learned:
            self._learned[at] = learn(self.w, at)
        return self._learned[at]

    def adj(self, at):
        return {i: s['adj'] for i, s in self.learned(at).items()}

    def scores(self, ids, at):
        """(candidate, today's formula v5), both as they would have stood at `at`."""
        snap = self.te.Snapshot(self.lib, self.history, at)
        base = self.te.v5_scores(self.lib, ids, at, snap.star, snap.play_count, snap.last_played)
        adj = self.adj(at)
        return base * self.te.np.array([1 + C['ranking_w'] * adj.get(i, 0) for i in ids]), base

    def knows(self, at):
        """Songs with choices or skips behind them by then. A star alone is what today's formula has too."""
        return sum(1 for x in self.learned(at).values() if x['choices'] or x['automatic'] or x['skipSittings'])

    def holdout(self):
        te, folds = self.te, []
        for k in range(1, te.FOLDS + 1):
            cut = self.now - k * te.HOLDOUT_DAYS * DAY_MS
            ids, y, wt = te.outcomes(self.lib, self.history, cut, cut + te.HOLDOUT_DAYS * DAY_MS)
            if len(ids) < te.MIN_EVAL_TRACKS or len(y) - y.sum() < te.MIN_EVAL_NEG or self.knows(cut) < C['min_known']:
                continue
            a, b = self.scores(ids, cut)
            folds.append((a, b, y, wt))
        if len(folds) < 2:
            return 'cannot grade', f'{len(folds)} of the 2 four-week periods it needs', {}
        gains = [te.wauc(a, y, wt) - te.wauc(b, y, wt) for a, b, y, wt in folds]
        rnd, boots = te.np.random.default_rng(11), []
        for _ in range(te.BOOTSTRAP):
            g = []
            for a, b, y, wt in folds:
                n = rnd.integers(0, len(y), len(y))
                u, v = te.wauc(a[n], y[n], wt[n]), te.wauc(b[n], y[n], wt[n])
                if u is not None and v is not None:
                    g.append(u - v)
            if g:
                boots.append(sum(g) / len(g))
        boots.sort()
        gain, low, won = sum(gains) / len(gains), boots[int(.05 * len(boots))] if boots else -1, sum(1 for g in gains if g > 0)
        ok = gain >= te.MIN_GAIN and low > 0 and won * 2 > len(folds)
        return 'cleared' if ok else 'failed', f'{gain:+.3f} over {len(folds)} periods, better in {won}; needs {te.MIN_GAIN:+.2f} and to be sure of it', {
            'gain': round(gain, 4), 'gainLowerBound': round(low, 4), 'periods': len(folds), 'won': won}

    def strip(self):
        te = self.te
        at = self.now - te.STRIP_FROZEN_DAYS * DAY_MS
        groups = te.strip_groups(self.ledger, te.playlist_members(), self.lib, at)
        if len(groups) < te.STRIP_MIN_GROUPS:
            return 'cannot grade', f'{len(groups)} of the {te.STRIP_MIN_GROUPS} suggestion strips it needs', {}
        if self.knows(at) < C['min_known']:
            return 'cannot grade', 'no listening with reasons from before the strips', {}
        ids = sorted({i for _, kept, passed in groups for i in kept + passed})
        a, b = self.scores(ids, at)
        r = te.paired_agreement(groups, dict(zip(ids, a)), dict(zip(ids, b)))
        ok = r['a'] >= r['b'] - .02 and not r['ub'] < 0
        return 'cleared' if ok else 'failed', f"{r['gain']:+.3f} over {r['groups']} strips; must not be worse", {'gain': round(r['gain'], 4), 'gainUpperBound': round(r['ub'], 4)}

    def quiz(self):
        te = self.te
        try:
            questions = te.load_quiz_questions(self.p['quiz'], self.lib)
        except (OSError, ValueError) as e:
            return 'cannot grade', f'no quiz answers to read ({type(e).__name__})', {}
        at = max(questions[0][0], self.now - te.QUIZ_GRADE_DAYS * DAY_MS) if questions else self.now
        graded = [q for q in questions if q[0] >= at]
        if len(graded) < te.QUIZ_MIN_QUESTIONS:
            return 'cannot grade', f'{len(graded)} of the {te.QUIZ_MIN_QUESTIONS} new quiz answers it needs, and the quiz is closed', {}
        if self.knows(at) < C['min_known']:
            return 'cannot grade', 'no listening with reasons from before the answers', {}
        ids = sorted({i for _, pairs in graded for pair in pairs for i in pair})
        a, b = self.scores(ids, at)
        r = te.quiz_agreement(graded, dict(zip(ids, a)), dict(zip(ids, b)))
        ok = r['gainUpperBound'] >= 0
        return 'cleared' if ok else 'failed', f"{r['gain']:+.3f} over {r['questions']} answers; must not be worse", {'gain': r['gain'], 'gainUpperBound': r['gainUpperBound']}

    def gates(self):
        each = {}
        for name, run in (('holdout', self.holdout), ('strip', self.strip), ('quiz', self.quiz)):
            try:
                says, why, numbers = run() if self.te else ('cannot grade', self.why, {})
            except Exception as e:   # noqa: BLE001 — a gate that breaks is not a pass
                says, why, numbers = 'cannot grade', f'{type(e).__name__}: {e}'[:200], {}
            each[name] = {'says': says, 'why': why, **numbers}
        return {'each': each, 'clearsAll': all(g['says'] == 'cleared' for g in each.values()),
                'against': "today's formula v5, with this candidate's adjustment on top"}

    def later(self):
        """His own choices in a month, guessed from what was known before it."""
        periods, span = [], C['recent_days'] * DAY_MS
        for k in range(1, C['later_periods'] + 1):
            cut = self.now - k * span
            xs = defaultdict(list)
            for x in self.w.listens:
                if cut <= x['t'] < cut + span and x['heardS'] >= C['glance_s'] and x['cause'] != 'unknown':
                    xs[x['id']].append(x)
            ids = sorted(xs)
            yes = [any(x['chose'] for x in xs[i]) for i in ids]
            if len(ids) < C['later_min_songs'] or min(sum(yes), len(yes) - sum(yes)) < C['later_min_each'] or self.knows(cut) < C['min_known']:
                continue
            known = self.adj(cut)
            adj = [known.get(i, 0) for i in ids]
            ranked = {'candidate': None, 'today': None}
            if self.te:
                a, b = self.scores(ids, cut)
                ranked = {'candidate': [float(v) for v in a], 'today': [float(v) for v in b]}
            saved = {a['id'] for a in self.w.acts if cut <= a['t'] < cut + span and a['act'] in ('add', 'save', 'star') and not a.get('undo')}

            def top(score):
                if score is None:
                    return None
                n = max(1, int(len(ids) * C['top_share']))
                best = [i for _, i in sorted(zip(score, ids), key=lambda r: (-r[0], r[1]))[:n]]
                part = lambda f: round(sum(1 for i in best if f(i)) / n, 4)
                return {'chosen': part(lambda i: any(x['chose'] for x in xs[i])), 'skipped': part(lambda i: any(x['skip'] for x in xs[i])), 'saved': part(lambda i: i in saved),
                        'artistsPer100': round(100 * len({self.w.lib[i]['artist'].lower() for i in best}) / n), 'playsPerSong': round(sum(len(xs[i]) for i in best) / n, 2)}
            periods.append({'from': day_name(day_of(cut)), 'to': day_name(day_of(cut + span)), 'songs': len(ids), 'chosen': sum(yes),
                            'auc': {'adjustment': auc(adj, yes), **{k: auc(v, yes) if v else None for k, v in ranked.items()}},
                            'topFifth': {k: top(v) for k, v in ranked.items()}})
        return {'says': 'measured' if periods else 'not enough yet', 'periods': periods,
                'note': 'A look back can show what this would have guessed. It cannot show that different lists would change what he plays.'}


def ranking(w, songs, state, n=20):
    """Today's order beside the candidate's, from the scores the engine already published."""
    if state is None:
        return {'basis': None, 'today': [], 'candidate': [], 'up': [], 'down': []}
    base = {}
    for k, v in state['tracks'].items():
        i, score = song_id(k), number(v[0]) if isinstance(v, list) and v else None
        if i in w.lib and score is not None:
            base[i] = score
    new = {i: s * (1 + C['ranking_w'] * (songs[i]['adj'] if i in songs else 0)) for i, s in base.items()}
    place = lambda m: {i: k + 1 for k, i in enumerate(sorted(m, key=lambda i: (-m[i], i)))}
    a, b = place(base), place(new)
    row = lambda i: {'id': i, 'title': w.lib[i]['title'], 'artist': w.lib[i]['by'], 'today': a[i], 'candidate': b[i]}
    moved = sorted((i for i in base if i in songs and a[i] != b[i]), key=lambda i: (b[i] - a[i], i))
    return {'basis': 'taste-state.json', 'learnedFormulaLive': state.get('promoted') is True, 'today': [row(i) for i in sorted(a, key=a.get)[:n]], 'candidate': [row(i) for i in sorted(b, key=b.get)[:n]],
            'up': [row(i) for i in moved[:10] if b[i] < a[i]], 'down': [row(i) for i in reversed(moved[-10:]) if b[i] > a[i]]}


# ── words ───────────────────────────────────────────────────────────────────

def many(n, thing):
    return f'{n} {thing}{"s" * (n != 1)}'


def explain(s):
    out = [f"{s['title']} by {s['artist']}: {s['adj']:+.2f} on a scale from -1 to +1."]
    same = defaultdict(list)
    for e in s['evidence']:
        same[(e['what'], e['weight'])].append(e['day'] or '')
    for (what, weight), days in same.items():
        when = f'{len(days)} times, last {max(days)}' if len(days) > 1 else days[0]
        out.append(f"- {what[0].upper()}{what[1:]}{f' ({when})' if when else ''}: {weight:+g}{' each' * (len(days) > 1)}")
    if s['star'] or s['automatic']:
        out.append("- The star and the plays already count in today's score, so the number above leaves them out.")
    if s['recent'] is not None and abs(s['recent']) >= .1:
        out.append(f"- Chosen {'more' if s['recent'] > 0 else 'less'} than usual in the last 30 days.")
    if s['fatigue']:
        out.append('- A favourite being skipped lately, so it rests for a while.')
    return out


def strongest(songs):
    return max(songs.values(), key=lambda s: (s['adj'], s['lasting'], s['choices'], -s['id']), default=None)


def words(r):
    c, d, main = r['coverage'], r['discovery'], str(C['primary'])
    head = d['returns'][main]
    out = ['# What you choose', '', f"Built {r['builtAt'][:10]}. Nothing here changes what the apps play.", '']
    if c['from']:
        out += [f"Reasons have been kept since {c['from']} ({many(c['days'], 'day')}): {many(c['listens'], 'listen')}, {c['chosen']} of songs you chose, "
                f"{c['unknownCause']} with no reason. Anything older counts as unknown.", '']
    else:
        out += ['No listens with a reason yet, so there is nothing to learn from.', '']
    out += ['## New songs you came back to', '']
    if head['share'] is None:
        out.append(f"Within 30 days: not enough yet. {head['chose']} of {head['measured']} so far; it takes {C['min_measured']}.")
    else:
        out.append(f"Within 30 days: {head['chose']} of {head['measured']} ({head['says']}).")
    out.append(f"Too new to say: {head['tooYoung']}. Played again with no reason known: {head['unknown']}.")
    out.append('Other windows: ' + ', '.join(f"{k} days {v['chose']} of {v['measured']}" for k, v in d['returns'].items() if k != main) + '.')
    if d['beforeCapture'] or d['unsureIfNew']:
        out.append(f"Left out: {d['beforeCapture']} first heard before reasons were kept, {d['unsureIfNew']} you may have known already.")
    if r['foundHimself'] or r['firstHeardUnknown']:
        out.append(f"Not counted as discoveries: {r['foundHimself']} on one of the app's lists that you first heard another way, {r['firstHeardUnknown']} first heard with no reason known.")
    out.append('')
    for s in d['cameBack'][:15]:
        extra = [f"saved {s['saved']}"] * bool(s['saved']) + [f"starred {s['starred']}"] * bool(s['starred']) + ['still chosen months later'] * s['stillChosenMonthsLater']
        out.append(f"- {s['title']} by {s['artist']}, from {SOURCES[s['source']]}: heard {s['firstHeard']}, chosen again {s['chosenAgain']}{''.join(', ' + x for x in extra)}")
    back, al = r['rediscovery']['returns'][main], r['albums']['returns'][main]
    out += ['' if d['cameBack'] else None, '## Old songs brought back, and albums', '',
            f"Songs you had not played in 90 days: {back['chose']} of {back['measured']} chosen again within 30 days.",
            f"New albums: {al['chose']} of {al['measured']} put on again within 30 days.", '', '## Where they came from', '',
            '| Source | Shown | Heard | Chosen again in 30 days |', '|---|---|---|---|']
    out += [f"| {SOURCES[k][0].upper()}{SOURCES[k][1:]} | {v['shown']} | {v['heard']} | {v['chose30']} of {v['measured30']}{', not enough yet' if v['says'] == 'not enough yet' else ''} |" for k, v in r['bySource'].items()]
    st = r['bySource']['store']
    out += ['', f"The Record Store has stocked {many(st['stocked'], 'record')}. With no sure link to a song in the library: {st['notLinked']}.", '']
    out += ['## Artists', '', 'Strong means many different songs over several albums, not many plays.', '']
    out += [f"- {a['artist']}: {a['strength']:.2f} ({many(a['songsChosen'], 'song')} on {many(a['albumsChosen'], 'album')}, {many(a['plays'], 'play')})" for a in r['artists'][:10]] or ['Not enough yet.']
    if r['fatigue']:
        out += ['', '## Resting', ''] + [f"- {s['title']} by {s['artist']}: skipped in {s['skips']} sittings lately" for s in r['fatigue'][:10]]
    if r['strongest']:
        out += ['', '## Why the strongest song is there', ''] + explain(r['songs'][str(r['strongest'])])
    k = r['ranking']
    out += ['', "## Today's order and this one", '']
    if k['basis'] and k['today']:
        out += ['| | Today | With your choices |', '|---|---|---|']
        out += [f"| {n + 1} | {a['title']} by {a['artist']} | {b['title']} by {b['artist']}{'' if b['today'] == b['candidate'] else ' (was ' + str(b['today']) + ')'} |" for n, (a, b) in enumerate(zip(k['today'][:10], k['candidate'][:10]))]
    else:
        out.append("Today's scores could not be read.")
    names = {'holdout': 'Guesses the last months better', 'strip': 'Agrees with what you add to playlists', 'quiz': 'Agrees with your quiz answers'}
    out += ['', '## Is it better?', ''] + [f"- {names[n]}: {g['says']}. {g['why'][0].upper()}{g['why'][1:]}." for n, g in r['gates']['each'].items()]
    for q in r['later']['periods']:
        both = f"{q['auc']['candidate']:.2f} against {q['auc']['today']:.2f} today" if q['auc']['today'] is not None else f"{q['auc']['adjustment']:.2f}"
        out.append(f"- {q['from']} to {q['to']}: told a song you chose from one you didn't {both} (0.50 is a coin flip)")
        if q['topFifth']['today']:
            a, b = q['topFifth']['candidate'], q['topFifth']['today']
            out.append(f"  Its top fifth: {a['chosen']:.0%} chosen ({b['chosen']:.0%} today), {a['skipped']:.0%} skipped ({b['skipped']:.0%}), {a['saved']:.0%} saved ({b['saved']:.0%}), "
                       f"{a['artistsPer100']} artists per 100 songs ({b['artistsPer100']}), {a['playsPerSong']} plays a song ({b['playsPerSong']})")
    if not r['later']['periods']:
        out.append('- Your choices in a later month: not enough yet.')
    out += ['', r['later']['note'].replace('he plays', 'you play'), '']
    return '\n'.join(x for x in out if x is not None)


# ── the run ─────────────────────────────────────────────────────────────────

def write(folder, name, text):
    """Whole or not at all, and only in our own folder."""
    os.makedirs(folder, exist_ok=True)
    path = os.path.join(folder, name)
    tmp = f'{path}.tmp.{os.getpid()}'
    try:
        with open(tmp, 'w', encoding='utf-8') as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)


def dump(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(',', ':')) + '\n'


def build(p, now, inputs, counts):
    records, torn = read_records(p, inputs)
    # Kept first: the usage log forgets after 120 days, whatever else goes wrong tonight.
    if inputs.state['kept']['state'] == 'unreadable':
        raise RuntimeError('events.jsonl is there but cannot be read; not writing over it')
    write(p['out'], 'events.jsonl', ''.join(dump(r) for r in records) + ''.join(x + '\n' for x in torn))
    lib = read_library(p, inputs)
    if not lib:
        raise RuntimeError('no library to read')
    history, lost = read_history(p, lib, inputs)
    ledger = read_ledger(p, inputs)
    w = World(lib, records, history, now)
    songs = learn(w, now)
    rows, store = recommendations(p, w, inputs, ledger)
    if inputs.state['recommended']['state'] != 'unreadable':
        write(p['out'], 'recommended.jsonl', ''.join(dump(r) for r in rows))
    state = inputs.json('today', p['today'], lambda d: isinstance(as_dict(d).get('tracks'), dict))
    judge = Judge(p, w, history, ledger, now)
    top = strongest(songs)
    counts.update(records=len(records), listens=len(w.listens), acts=len(w.acts), beforeAdded=w.before_added, songs=len(songs), recommended=len(rows))
    coverage = {'from': day_name(w.coverage), 'days': day_of(now) - w.coverage + 1 if w.coverage is not None else 0, 'listens': len(w.listens),
                'chosen': sum(1 for x in w.listens if x['chose']), 'unknownCause': sum(1 for x in w.listens if x['cause'] == 'unknown'),
                'historyWithoutSong': lost, 'devices': dict(sorted(Counter(x['device'] for x in w.listens).items()))}
    report = {'v': 1, 'model': MODEL, 'builtAt': iso(now), 'live': False, 'coverage': coverage, **discoveries(w, rows, store, ledger, songs, now),
              'artists': artists_of(w, songs)[:200],
              'fatigue': [{'id': i, 'title': s['title'], 'artist': s['artist'], 'skips': s['_tired'], 'cooling': s['fatigue']}
                          for i, s in sorted(songs.items(), key=lambda r: (-r[1]['fatigue'], r[0])) if s['fatigue'] > 0],
              'session': session_of(w, now), 'ranking': ranking(w, songs, state), 'gates': judge.gates(), 'later': judge.later(),
              'strongest': top and top['id'],
              'songs': {str(i): {k: v for k, v in s.items() if k[0] != '_'} for i, s in songs.items()},
              'config': {k: list(v) if isinstance(v, tuple) else v for k, v in C.items()}}
    text = words(report)
    write(p['out'], 'report.json', dump(report))
    write(p['out'], 'report.md', text)
    # Last: homemini reads this one, so it only moves when everything before it worked.
    write(p['out'], 'scores.json', dump({'v': 1, 'model': MODEL, 'builtAt': iso(now), 'live': False, 'coverageFrom': coverage['from'],
                                         'tracks': {str(i): s['adj'] for i, s in songs.items()}}))
    return report


def ask(p, which):
    try:
        with open(os.path.join(p['out'], 'report.json'), encoding='utf-8') as f:
            r = json.load(f)
    except (OSError, ValueError):
        print('No report yet.')
        return 1
    s = r['songs'].get(str(r['strongest'] if which == 'strongest' else which))
    print('\n'.join(explain(s)) if s else 'Nothing known about that song yet.')
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description='Which songs he chose, and which discoveries he came back to.')
    ap.add_argument('--song', nargs='?', const='strongest', help='explain one song by its library id; with no id, the strongest')
    args = ap.parse_args(argv)
    p, began = paths(), time.time()
    if args.song:
        return ask(p, args.song)
    now = float(os.environ.get('JT_TI_NOW') or time.time() * 1000)
    inputs, counts, report, error = Inputs(), {}, None, None
    try:
        report = build(p, now, inputs, counts)
    except Exception as e:   # noqa: BLE001 — said in status.json and by the exit code; last night's files stand
        error = f'{type(e).__name__}: {e}'[:300]
    status = {'v': 1, 'model': MODEL, 'ok': error is None, 'at': iso(now), 'seconds': round(time.time() - began, 1), 'live': False,
              **({'error': error} if error else {}), 'inputs': inputs.state, 'counts': counts}
    write(p['out'], 'status.json', json.dumps(status, indent=1, ensure_ascii=False) + '\n')
    if error:
        print(f'taste intent: FAILED: {error}')
        return 1
    d = report['discovery']['returns'][str(C['primary'])]
    print(f"taste intent: {counts['songs']} songs with evidence, reasons since {report['coverage']['from']}; came back in 30 days: {d['chose']} of {d['measured']}, {d['says']}")
    return 0


if __name__ == '__main__':
    sys.exit(main())
