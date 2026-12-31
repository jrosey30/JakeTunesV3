#!/usr/bin/env python3
"""taste_intent (Brief 278): what counts as choosing, the discovery measure, the gates' words,
and that it writes nothing outside its own folder. Every song and listen here is invented.

Run: /usr/bin/python3 scripts/tests/test_taste_intent.py
"""
import contextlib
import hashlib
import importlib.util
import io
import json
import os
import shutil
import sys
import tempfile
import unittest
import uuid
from datetime import datetime, timedelta, timezone
from unittest import mock
from zoneinfo import ZoneInfo

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPTS = os.path.dirname(HERE)
NY = ZoneInfo('America/New_York')
spec = importlib.util.spec_from_file_location('taste_intent', os.environ.get('TASTE_INTENT_PY') or os.path.join(SCRIPTS, 'taste_intent.py'))
ti = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ti)

NOW = datetime(2027, 6, 1, 4, 50, tzinfo=NY)
MAC = {'iphone': 'phone', 'macbook': 'laptop', 'workmini': 'workmini'}


def ny(month, day, hour=12, minute=0, year=2027):
    return datetime(year, month, day, hour, minute, tzinfo=NY)


def ago(days, hour=12, minute=0):
    return (NOW - timedelta(days=days)).replace(hour=hour, minute=minute)


def iso(d):
    return d.astimezone(timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.000Z')


class Base(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp(prefix='ti-')
        self.addCleanup(shutil.rmtree, self.d, True)
        self.n = 0
        self.songs, self.usage, self.history, self.listens, self.ledger = {}, [], [], [], []
        self.mixes, self.store, self.state = [], None, None
        self.now = NOW
        os.makedirs(self.p('work', 'in'))
        env = {'JT_TE_UD': self.p('ud'), 'JT_TE_WORK': self.p('work'), 'JT_TE_STATE': self.p('work', 'in'),
               'JT_TE_HISTORY': self.p('history.jsonl'), 'JT_TE_LIBRARY': self.p('library.json'),
               'JT_TE_MIXES': self.p('mixes-cache.json'), 'JT_TE_LEDGERS': self.p('ledger.jsonl'),
               'JT_TE_QUIZ': self.p('answers.jsonl'), 'JT_TI_USAGE_DIR': self.p('usage-log'),
               'JT_TI_LISTENS': self.p('mobile-listening-log.jsonl'), 'JT_TI_STORE': self.p('store-picks.json'),
               'JT_TE_NOTIFY': '0'}
        patch = mock.patch.dict(os.environ, env)
        patch.start()
        self.addCleanup(patch.stop)

    def p(self, *a):
        return os.path.join(self.d, *a)

    def uid(self):
        self.n += 1
        return str(uuid.UUID(int=self.n))

    def song(self, sid, artist='The Lanterns', album='Paper Boats', added=None, star=None, plays=0, **kw):
        self.songs[sid] = {'id': sid, 'title': kw.pop('title', f'Song {sid}'), 'artist': artist, 'album': album, 'genre': 'Rock',
                           'year': 2020, 'duration': 200_000, 'playCount': plays, 'dateAdded': iso(added or ny(1, 1, year=2025)),
                           'rating': 5 if star else 0, **({'starredAt': str(int(star.timestamp() * 1000))} if star else {}), **kw}
        return sid

    def event(self, name, at, device, detail, rx=None):
        return {'t': iso(at), 'kind': 'listen', 'name': name, 'device': device, 'app': 'phone' if device == 'iphone' else 'desktop',
                'build': 'abc1234', 'rx': iso(rx or at + timedelta(minutes=5)), 'detail': detail}

    def listen(self, sid, at, cause='advance', end='finished', heard=None, device='iphone', history=True, rx=None, **kw):
        """One playback: the context record, and the play or skip the logs hold for it."""
        heard = {'finished': 200}.get(end, 60) if heard is None else heard
        d = {'v': 1, 'occ': self.uid(), 'id': sid, 'sel': 'mix', 'cause': cause, 'end': end, 'dur': 200, 'heard': heard, 'pos': heard,
             'run': f'{device}-{at:%m%d%H}'}
        if cause in ('tap', 'queue-tap', 'replay'):
            d['sel'] = 'song'
        d.update(kw)
        ev = self.event('listen.context', at, device, {k: v for k, v in d.items() if v is not None}, rx)
        self.usage.append(ev)
        if history:
            self.heard(sid, at + timedelta(seconds=heard), MAC[device], 'play' if heard >= 160 else 'skip', heard / 2)
        if end == 'finished' and sid in self.songs:
            self.songs[sid]['playCount'] += 1
        return ev

    def heard(self, sid, at, device='ipod', kind='play', pct=100):
        self.history.append({'ts': iso(at), 'device': device, 'kind': kind, 'pct': pct, 'artist': 'x', 'title': 'y', 'trackId': sid})

    def act(self, act, sid, at, device='iphone', **kw):
        ev = self.event('listen.act', at, device, {'v': 1, 'act': act, 'id': sid, **kw})
        self.usage.append(ev)
        return ev

    def pick(self, artist, title, song=None, week='2027-04-02', kind='song', **saved):
        """One record in the store's Friday stock, saved into the library as `song` when given."""
        self.store = self.store or {'version': 1, 'batches': {}, 'notForMe': {}, 'saves': {}}
        pid = f'{kind}:{artist.lower()}:{title.lower()}'
        b = self.store['batches'].setdefault(week, {'file': f'recordstore-{week}.json', 'week': week, 'picks': [], 'answers': {}, 'records': [],
                                                    'arrivedAt': datetime.fromisoformat(week + 'T09:00:00').replace(tzinfo=NY).timestamp() * 1000})
        b['picks'].append({'id': pid, 'type': kind, 'artist': artist, 'title': title})
        b['records'].append({'id': pid, 'type': kind, 'artist': artist, 'title': title, 'week': week})
        if song is not None:
            self.store['saves'][pid] = {'at': iso(ny(4, 2, 10)), 'ok': True, 'song': song, **saved}
        return pid

    def write(self):
        json.dump({'tracks': list(self.songs.values())}, open(self.p('library.json'), 'w'))
        os.makedirs(self.p('usage-log'), exist_ok=True)
        for f in os.listdir(self.p('usage-log')):
            os.remove(self.p('usage-log', f))
        for e in self.usage:
            day = datetime.fromisoformat(e['t'].replace('Z', '+00:00')).astimezone(NY).strftime('%Y-%m-%d')
            with open(self.p('usage-log', day + '.jsonl'), 'a') as f:
                f.write(json.dumps(e) + '\n')
        for name, rows in (('history.jsonl', self.history), ('mobile-listening-log.jsonl', self.listens), ('ledger.jsonl', self.ledger)):
            with open(self.p(name), 'w') as f:
                f.writelines(json.dumps(r) + '\n' for r in rows)
        json.dump({'date': '2027-05-31', 'mixes': [], 'servedHistory': self.mixes}, open(self.p('mixes-cache.json'), 'w'))
        if self.store:
            json.dump(self.store, open(self.p('store-picks.json'), 'w'))
        if self.state:
            json.dump(self.state, open(self.p('work', 'in', 'taste-state.json'), 'w'))

    def run_it(self, now=None, write=True, args=()):
        if write:
            self.write()
        out = io.StringIO()
        with mock.patch.dict(os.environ, {'JT_TI_NOW': str(int((now or self.now).timestamp() * 1000))}), contextlib.redirect_stdout(out):
            rc = ti.main(list(args))
        self.said = out.getvalue()
        return rc

    def out(self, name):
        text = open(self.p('work', 'intent', name)).read()
        return text if name.endswith('.md') else [json.loads(x) for x in text.splitlines() if x] if name.endswith('.jsonl') else json.loads(text)

    def results(self, **kw):
        self.assertEqual(self.run_it(**kw), 0)
        return self.out('scores.json')['tracks'], self.out('report.json'), self.out('status.json')

    def snapshot(self, root):
        found = {}
        for folder, _, files in os.walk(root):
            for f in files:
                q = os.path.join(folder, f)
                found[os.path.relpath(q, root)] = hashlib.sha1(open(q, 'rb').read()).hexdigest()
        return found


class SongIdTest(unittest.TestCase):
    def test_song_0_is_a_song_and_a_blank_is_not(self):
        self.assertEqual(ti.song_id(0), 0)
        self.assertEqual(ti.song_id('0'), 0)
        self.assertEqual(ti.song_id(1), 1)
        for blank in (None, '', ' ', -1, '-1', True, False, 0.5):
            self.assertIsNone(ti.song_id(blank), blank)


class ChoosingTest(Base):
    def test_the_one_rule(self):
        for cause in ('tap', 'queue-tap', 'replay'):
            self.assertTrue(ti.deliberate({'cause': cause}))
        for cause in ('advance', 'next', 'previous', 'shuffle', 'repeat', 'resume', 'unknown'):
            self.assertFalse(ti.deliberate({'cause': cause}))
        self.assertTrue(ti.deliberate({'cause': 'advance', 'hand': True}))

    def test_tapping_play_on_an_album_or_a_mix_chooses_that_and_not_its_first_song(self):
        self.assertTrue(ti.chose_song({'cause': 'tap', 'sel': 'song', 'from': 'mix'}))
        self.assertTrue(ti.chose_song({'cause': 'tap'}))
        for sel in ('album', 'playlist', 'mix', 'artist', 'genre', 'station', 'tape', 'shuffle'):
            self.assertFalse(ti.chose_song({'cause': 'tap', 'sel': sel}), sel)
            self.assertTrue(ti.chose_song({'cause': 'queue-tap', 'sel': sel}), sel)

    def test_an_album_he_queued_is_an_album_he_chose(self):
        self.assertTrue(ti.chose_song({'cause': 'advance', 'hand': True, 'sel': 'song'}))
        self.assertFalse(ti.chose_song({'cause': 'advance', 'hand': True, 'sel': 'album'}))

    def test_an_album_added_to_up_next_reads_the_same_from_the_phone_and_the_mac(self):
        """The phone marks every song of it as his, the Mac only the first. No selId on either."""
        answers = []
        for marked in (12, 1):
            self.usage, self.history = [], []
            for i in range(1, 13):
                self.song(i)
            pick = self.uid()
            for i in range(1, 13):
                self.listen(i, ago(5, 18, 4 * i), sel='album', pick=pick, hand=True if i <= marked else None)
            shutil.rmtree(self.p('work', 'intent'), ignore_errors=True)
            scores, report, _ = self.results()
            answers.append((scores, report['albums']['chosen'], report['coverage']['chosen']))
        self.assertEqual(answers[0], answers[1])
        scores, albums, chosen = answers[0]
        self.assertEqual((len(albums), albums[0]['times'], chosen), (1, 1, 0))
        self.assertLessEqual(max(scores.values()), ti.squash(ti.CONFIG['auto_cap']))

    def test_a_queue_going_round_again_is_not_a_choice(self):
        self.assertTrue(ti.chose_song({'cause': 'advance', 'hand': True}))
        self.assertFalse(ti.chose_song({'cause': 'repeat', 'hand': True}))
        self.assertFalse(ti.chose_song({'cause': 'resume', 'hand': True}))

    def test_an_album_he_put_on_credits_the_album(self):
        for i in range(1, 9):
            self.song(i)
        pick = self.uid()
        for i in range(1, 9):
            self.listen(i, ago(5, 20, 4 * i), cause='tap' if i == 1 else 'advance', sel='album', selId='a1', pick=pick)
        scores, report, _ = self.results()
        cap = ti.squash(ti.CONFIG['auto_cap'])
        self.assertTrue(all(0 < report['songs'][str(i)]['lasting'] <= cap for i in range(1, 9)))
        self.assertEqual(set(scores.values()), {0})
        self.assertEqual(report['albums']['chosen'][0]['times'], 1)


class EvidenceTest(Base):
    def one(self, sid):
        return self.out('report.json')['songs'][str(sid)]

    def said_about(self, sid):
        return '\n'.join(ti.explain(self.one(sid)))

    def test_no_evidence_no_entry(self):
        for i in range(1, 8):
            self.song(i, plays=50)
        self.heard(1, ago(3))                                          # an iPod play: no reason known
        self.listen(2, ago(3), cause='unknown')
        self.listen(3, ago(3), end='failed', heard=40)
        self.listen(4, ago(3), end='interrupted', heard=90)
        self.listen(5, ago(3), end='skip', heard=3)                    # a glance
        self.listen(6, ago(3), end='skip', heard=180)                  # left at 90%
        scores, report, _ = self.results()
        self.assertEqual(scores, {})
        self.assertEqual(report['coverage']['unknownCause'], 1)

    def test_one_strongest_weight_an_action_and_a_cap_a_sitting(self):
        self.song(1), self.song(2)
        self.listen(1, ago(4, 9), cause='tap', **{'from': 'search'})
        for m in range(6):
            self.listen(2, ago(4, 15, 4 * m), cause='replay')
        self.results()
        self.assertEqual(self.one(1)['choices'], ti.CONFIG['w_search'])
        self.assertEqual(self.one(2)['choices'], ti.CONFIG['sitting_cap'])

    def test_separate_days_are_worth_more(self):
        self.song(1), self.song(2)
        for h in (9, 13, 17):
            self.listen(1, ago(3, h), cause='tap')
        for d in (3, 4, 5):
            self.listen(2, ago(d, 9), cause='tap')
        scores, _, _ = self.results()
        self.assertGreater(scores['2'], scores['1'])
        self.assertGreater(self.one(2)['choices'], 3 * ti.CONFIG['w_direct'] * .97)

    def test_a_long_way_back_is_named(self):
        self.song(1)
        self.heard(1, ago(200))
        self.listen(1, ago(2), cause='tap')
        self.results()
        self.assertIn('back after 198 days', json.dumps(self.one(1)['evidence']))

    def test_automatic_plays_alone_never_pass_their_cap_or_make_a_favourite(self):
        self.song(1)
        for d in range(1, 120):
            self.listen(1, ago(d), cause='shuffle')
        self.results()
        self.assertLessEqual(self.one(1)['lasting'], ti.squash(ti.CONFIG['auto_cap']))
        self.assertFalse(self.one(1)['favourite'])

    def test_a_tap_that_was_not_heard_is_not_a_choice(self):
        self.song(1), self.song(2)
        self.listen(1, ago(2), cause='tap', end='replaced', heard=4)
        self.listen(2, ago(2), cause='tap', end='failed', heard=0)
        self.assertEqual(self.results()[0], {})

    def test_the_needle_moved_to_the_end_is_not_a_listen(self):
        self.song(1)
        self.listen(1, ago(2), heard=12, pos=200, seek=True)
        self.listen(1, ago(3), heard=None, pos=200, seek=True)
        self.usage[-1]['detail'].pop('heard')
        self.assertEqual(self.results()[0], {})

    def test_one_skip_is_weak_and_skips_across_sittings_are_not(self):
        self.song(1), self.song(2)
        self.listen(1, ago(2), end='skip', heard=30)
        for d in (2, 5, 9):
            self.listen(2, ago(d), end='skip', heard=30)
        scores, _, _ = self.results()
        self.assertGreaterEqual(scores['1'], ti.squash(ti.CONFIG['w_single_skip']))
        self.assertLess(scores['2'], ti.squash(ti.CONFIG['w_repeated_early_skips']))

    def test_a_burst_of_skips_says_nothing(self):
        for i in range(1, 8):
            self.song(i)
        for d in (2, 3, 4):
            for i in range(1, 8):
                self.listen(i, ago(d, 9) + timedelta(seconds=14 * i), end='skip', heard=13)
        self.assertEqual(self.results()[0], {})

    def test_a_favourite_skipped_for_a_while_cools_then_comes_back(self):
        self.song(1, star=ago(400))
        for d in (150, 130, 110, 90):
            self.listen(1, ago(d), cause='tap')
        before = self.results()[0]['1']
        for d in (6, 4, 2):
            self.listen(1, ago(d), end='skip', heard=40)
        cooled, report, _ = self.results()
        self.assertLess(cooled['1'], before - .2)
        self.assertEqual(report['fatigue'][0]['id'], 1)
        lasting = self.one(1)['lasting']
        self.assertGreater(lasting, .5)                                # it is still a favourite
        later = self.results(now=NOW + timedelta(days=45))[0]['1']     # with time
        self.assertGreater(later, cooled['1'] + .2)
        self.listen(1, ago(1), cause='tap')                            # or by his own hand
        again, report, _ = self.results()
        self.assertGreater(again['1'], before - .05)
        self.assertEqual(report['fatigue'], [])

    def test_a_passing_obsession_fades(self):
        self.song(1), self.song(2), self.song(3)
        self.listen(3, ago(300), cause='tap')                          # capture has long been on
        for d in range(45, 65):
            self.listen(1, ago(d), cause='tap')
        for d in range(3, 23):
            self.listen(2, ago(d), cause='tap')
        scores, _, _ = self.results()
        self.assertGreater(scores['2'], scores['1'] + .2)
        self.assertGreater(scores['1'], 0)

    def test_recent_taste_waits_for_enough_days(self):
        self.song(1)
        self.listen(1, ago(10), cause='tap')
        self.results()
        self.assertIsNone(self.one(1)['recent'])

    def test_a_rejection_outweighs_everything_and_undo_takes_it_back(self):
        self.song(1, star=ago(100))
        for d in (30, 20, 10):
            self.listen(1, ago(d), cause='tap')
        before = self.results()[0]['1']
        self.act('reject', 1, ago(2))
        self.assertEqual(self.results()[0]['1'], -1)
        self.act('reject', 1, ago(1), undo=True)
        self.assertEqual(self.results()[0]['1'], before)

    def test_a_no_to_one_playlist_stays_with_that_playlist(self):
        self.song(1)
        self.act('reject', 1, ago(2), **{'from': 'suggestions'})
        self.assertEqual(self.results()[0], {})

    def test_undo_and_a_removal_take_back_an_add(self):
        for i in (1, 2, 3, 4):
            self.song(i)
            self.act('add', i, ago(9))
        self.act('add', 2, ago(8), undo=True)
        self.act('remove', 3, ago(8))
        self.act('remove', 4, ago(8))
        self.act('remove', 4, ago(8, 12, 1), undo=True)
        scores, _, _ = self.results()
        self.assertEqual(sorted(scores), ['1', '4'])
        self.assertEqual(self.one(1)['choices'], ti.CONFIG['w_playlist_add'])

    def test_taking_a_song_off_one_playlist_leaves_the_other_add(self):
        self.song(1)
        self.act('add', 1, ago(9)), self.act('add', 1, ago(7)), self.act('remove', 1, ago(5))
        self.results()
        self.assertEqual(self.one(1)['choices'], ti.CONFIG['w_playlist_add'])

    def test_a_star_and_plays_are_not_counted_a_second_time(self):
        """Today's score already has them: switching this on moves nothing until he has chosen something."""
        self.song(1, star=ago(40), plays=30), self.song(2)
        for d in (3, 5, 9):
            self.listen(2, ago(d))
        scores, _, _ = self.results()
        self.assertEqual((scores['1'], scores['2']), (0, 0))
        self.assertGreater(self.one(1)['lasting'], .4)
        self.listen(1, ago(2), cause='tap')
        self.assertGreater(self.results()[0]['1'], 0)
        self.assertIn('already', self.said_about(1))

    def test_a_star_counts_once_and_an_undone_unstar_keeps_its_first_day(self):
        self.song(1, star=ago(2)), self.song(2, star=ago(1, 9, 1)), self.song(3)
        self.act('star', 1, ago(2))
        self.act('unstar', 2, ago(1, 9))
        self.act('unstar', 2, ago(1, 9, 1), undo=True)
        self.act('star', 3, ago(5))
        self.act('unstar', 3, ago(4))
        scores, _, _ = self.results()
        self.assertEqual(self.one(1)['star'], ti.CONFIG['w_star'])
        self.assertEqual(scores['1'], scores['2'])
        self.assertIsNone(self.one(2)['starredOn'])
        self.assertNotIn('3', scores)

    def test_another_songs_listen_under_a_reused_id_is_not_this_song(self):
        self.song(1, added=ago(10))
        self.listen(1, ago(20), cause='tap')
        scores, _, status = self.results()
        self.assertEqual(scores, {})
        self.assertEqual(status['counts']['beforeAdded'], 1)
        self.listen(1, ago(10) - timedelta(minutes=30), cause='tap')   # inside the hour of slack
        self.assertIn('1', self.results()[0])

    def test_sessions_are_apart_by_device_and_short(self):
        for i in (1, 2, 3):
            self.song(i)
        self.listen(1, NOW - timedelta(minutes=40), cause='tap', device='macbook')
        self.listen(2, NOW - timedelta(minutes=30), cause='tap', device='macbook', prev=1)
        self.listen(3, NOW - timedelta(minutes=35), cause='tap')
        self.listen(3, NOW - timedelta(minutes=20), cause='advance', prev=2)
        _, report, _ = self.results()
        s = report['session']
        self.assertEqual(s['devices']['macbook']['chosen'], [1, 2])
        self.assertEqual(s['devices']['iphone']['chosen'], [3])
        self.assertEqual([(x['after'], x['chose']) for x in s['transitions']], [(1, 2)])
        _, report, _ = self.results(now=NOW + timedelta(hours=9))
        self.assertFalse(report['session']['devices']['macbook']['active'])


class SpoonTest(Base):
    def test_a_hundred_automatic_plays_do_not_outweigh_forty_chosen_ones(self):
        self.song(1, artist='Autoplay Twins', album='Loop'), self.song(2, artist='Autoplay Twins', album='Loop')
        for i in range(3, 17):
            self.song(i, artist='Ladle', album=f'Kitchen {i % 3}')
        for n in range(100):
            self.listen(1 + n % 2, ago(2 + n % 50, 8 + n % 10, n % 50), cause=('advance', 'shuffle', 'repeat')[n % 3])
        for n in range(40):
            self.listen(3 + n % 14, ago(3 + n, 21), cause='advance' if n % 8 == 7 else 'tap')
        scores, report, _ = self.results()
        artist = {a['artist']: a for a in report['artists']}
        self.assertEqual((artist['Autoplay Twins']['plays'], artist['Ladle']['plays']), (100, 40))
        self.assertGreater(artist['Ladle']['strength'], 3 * artist['Autoplay Twins']['strength'])
        self.assertEqual(artist['Ladle']['songsChosen'], 14)
        self.assertGreater(min(scores[str(i)] for i in range(3, 17)), max(scores['1'], scores['2']))
        lasting = {int(i): x['lasting'] for i, x in report['songs'].items()}
        self.assertGreater(min(lasting[i] for i in range(3, 17)), max(lasting[1], lasting[2]))

    def test_two_favourite_songs_are_weak_evidence_for_an_artist(self):
        for i in (1, 2):
            self.song(i, artist='Two Hits', album='One', star=ago(300))
        for i in range(3, 11):
            self.song(i, artist='Deep Shelf', album=f'LP {i % 3}')
        for d in range(1, 31):
            self.listen(1 + d % 2, ago(d), cause='tap')
        for d in range(1, 17):
            self.listen(3 + d % 8, ago(d, 20), cause='tap')
        artist = {a['artist']: a['strength'] for a in self.results()[1]['artists']}
        self.assertGreater(artist['Deep Shelf'], 2 * artist['Two Hits'])

    def test_various_artists_is_not_an_artist(self):
        self.song(1, artist='Various Artists', star=ago(9))
        self.song(2, artist='A Real Act', star=ago(9))
        self.assertEqual([a['artist'] for a in self.results()[1]['artists']], ['A Real Act'])


class RecordsTest(Base):
    def test_one_playback_is_one_record_and_the_fullest_wins(self):
        self.song(1)
        ev = self.listen(1, ago(3), cause='tap')
        self.usage.append(json.loads(json.dumps(ev)))                  # a batch sent twice
        ev['detail']['occ'] = ev['detail']['occ'].upper().replace('0', 'A')
        self.usage[-1]['detail']['occ'] = ev['detail']['occ']
        self.listens.append({'t': 'p', 'ts': iso(ago(3, 12, 3)), 'ar': 'x', 'ti': 'y', 'pct': 100, 'src': 'mobile',
                             'ctx': {'occ': ev['detail']['occ'].lower(), 'id': 1, 'cause': 'tap', 'end': 'finished'}})
        self.results()
        kept = self.out('events.jsonl')
        self.assertEqual(len(kept), 1)
        self.assertEqual(kept[0]['detail']['dur'], 200)
        self.assertEqual(self.out('report.json')['songs']['1']['choices'], ti.CONFIG['w_direct'])

    def test_a_listen_row_is_enough_when_the_usage_log_lost_it(self):
        self.song(1)
        self.listens.append({'t': 'p', 'ts': iso(ago(3)), 'ar': 'x', 'ti': 'y', 'pct': 100, 'src': 'mobile',
                             'ctx': {'occ': self.uid(), 'id': 1, 'sel': 'song', 'cause': 'tap', 'end': 'finished', 'heard': 190}})
        self.assertIn('1', self.results()[0])

    def test_the_same_act_twice_is_one(self):
        self.song(1)
        self.usage += [self.act('add', 1, ago(3))] * 2
        self.act('add', 1, ago(2), undo=True)
        self.assertEqual(self.results()[0], {})

    def test_a_word_about_a_store_record_is_not_a_broken_line(self):
        self.song(1)
        self.act('reject', 'album:somebody:something', ago(3), **{'from': 'store'})
        scores, _, status = self.results()
        self.assertEqual((scores, status['inputs']['usage']['badLines']), ({}, 0))

    def test_a_clock_that_was_wrong_moves_nothing(self):
        self.song(1)
        self.listen(1, ago(3), cause='tap')
        first = self.results()[0]
        self.listen(1, NOW + timedelta(days=400), cause='tap')
        self.listen(1, ny(1, 1, year=1971), cause='tap')
        scores, report, _ = self.results()
        self.assertEqual((scores, report['coverage']['from']), (first, ago(3).strftime('%Y-%m-%d')))

    def test_a_late_record_lands_on_its_own_day(self):
        self.song(1), self.song(2)
        self.listen(2, ago(40), cause='tap')
        self.results()
        self.listen(1, ago(35), cause='tap', rx=ago(1))
        self.results()
        self.assertIn(ago(35).strftime('%Y-%m-%d'), json.dumps(self.out('report.json')['songs']['1']['evidence']))

    def test_what_was_kept_outlives_the_usage_log(self):
        self.song(1)
        self.listen(1, ago(3), cause='tap')
        first = self.results()[0]
        self.usage = []
        self.assertEqual(self.results()[0], first)

    def test_old_logs_and_new_ones_together(self):
        self.song(1, plays=3), self.song(2)
        for d in (200, 190, 180):
            self.heard(1, ago(d), 'laptop')
        self.listen(2, ago(2), cause='tap', device='macbook')
        self.history.append({'ts': iso(ago(2)), 'device': 'laptop', 'kind': 'play', 'pct': 100, 'artist': 'x', 'title': 'no id'})
        self.history.append({'ts': iso(ago(2)), 'device': 'laptop', 'kind': 'play', 'pct': 100, 'trackId': 'seven'})
        scores, report, _ = self.results()
        self.assertEqual(sorted(scores), ['2'])
        self.assertEqual(report['coverage']['from'], ago(2).strftime('%Y-%m-%d'))
        self.assertEqual(report['coverage']['historyWithoutSong'], 2)

    def test_damaged_and_missing_inputs_are_named_never_a_crash(self):
        self.song(1)
        self.listen(1, ago(3), cause='tap')
        self.write()
        with open(self.p('usage-log', ago(3).strftime('%Y-%m-%d') + '.jsonl'), 'a') as f:
            f.write('{"t": "torn", "name":"listen.context"\n[1]\n{"t":5,"kind":"listen","name":"listen.context","detail":7}\n')
        for name in ('mixes-cache.json', 'store-picks.json'):
            open(self.p(name), 'w').write('{half')
        json.dump({'version': 1, 'batches': [3], 'saves': 'x'}, open(self.p('work', 'in', 'taste-state.json'), 'w'))
        open(self.p('history.jsonl'), 'w').write('5\nnull\n{"ts":[],"trackId":{}}\n')
        open(self.p('ledger.jsonl'), 'wb').write(b'\xff\xfe\n{"surface":"strip","key":5}\n')
        os.remove(self.p('mobile-listening-log.jsonl'))
        scores, _, status = self.results(write=False)
        self.assertIn('1', scores)
        self.assertEqual(status['inputs']['mixes']['state'], 'damaged')
        self.assertEqual(status['inputs']['store']['state'], 'damaged')
        self.assertEqual(status['inputs']['today']['state'], 'damaged')
        self.assertEqual(status['inputs']['listens']['state'], 'missing')
        self.assertEqual(status['inputs']['usage']['badLines'], 3)

    def test_no_library_says_so_and_leaves_last_nights_scores(self):
        self.song(1)
        self.listen(1, ago(3), cause='tap')
        self.results()
        old = open(self.p('work', 'intent', 'scores.json')).read()
        json.dump({'tracks': []}, open(self.p('library.json'), 'w'))   # a library with nothing in it is no library
        self.assertEqual(self.run_it(write=False), 1)
        self.assertEqual(open(self.p('work', 'intent', 'scores.json')).read(), old)
        os.remove(self.p('library.json'))
        self.assertEqual(self.run_it(write=False), 1)
        self.assertEqual(open(self.p('work', 'intent', 'scores.json')).read(), old)
        self.assertFalse(self.out('status.json')['ok'])

    def test_a_damaged_line_in_its_own_file_is_kept_and_costs_nothing_else(self):
        self.song(1)
        self.listen(1, ago(3), cause='tap')
        first = self.results()[0]
        with open(self.p('work', 'intent', 'events.jsonl'), 'a') as f:
            f.write('{"torn":')
        self.usage = []
        self.assertEqual(self.results()[0], first)
        self.assertIn('{"torn":', open(self.p('work', 'intent', 'events.jsonl')).read())

    def test_nothing_at_all(self):
        self.song(1)
        scores, report, _ = self.results()
        self.assertEqual(scores, {})
        self.assertIsNone(report['coverage']['from'])
        self.assertIn('not enough yet', self.out('report.md'))

    def test_the_same_inputs_give_the_same_files(self):
        self.song(1), self.song(2, star=ago(90))
        for d in range(1, 30):
            self.listen(1 + d % 2, ago(d), cause='tap' if d % 3 else 'advance')
        self.results()
        first = self.snapshot(self.p('work', 'intent'))
        self.usage.reverse(), self.history.reverse()
        shutil.rmtree(self.p('work', 'intent'))
        self.results()
        second = self.snapshot(self.p('work', 'intent'))
        first.pop('status.json'), second.pop('status.json')
        self.assertEqual(first, second)

    def test_it_writes_only_in_its_own_folder(self):
        self.song(1)
        self.listen(1, ago(3), cause='tap')
        self.state = {'v': 1, 'promoted': True, 'tracks': {'1': [.5, .5, 0]}}
        for f in ('taste-scorecard.json', 'taste-journal.jsonl', 'taste-engine-status.json'):
            open(self.p('work', f), 'w').write('{"mine":false}\n')
        self.write()
        cache = os.path.join(SCRIPTS, '__pycache__')
        before, had = self.snapshot(self.d), os.path.exists(cache)
        self.results(write=False)
        after = self.snapshot(self.d)
        self.assertEqual({k: v for k, v in after.items() if not k.startswith('work/intent/')}, before)
        self.assertEqual(sorted(k[len('work/intent/'):] for k in after if k.startswith('work/intent/')),
                         ['events.jsonl', 'recommended.jsonl', 'report.json', 'report.md', 'scores.json', 'status.json'])
        self.assertEqual(os.path.exists(cache), had)

    def test_asking_about_one_song_writes_nothing(self):
        self.song(1, title='Harbour Light')
        self.listen(1, ago(3), cause='tap', **{'from': 'search'})
        self.results()
        before = self.snapshot(self.d)
        self.assertEqual(self.run_it(write=False, args=['--song', '1']), 0)
        self.assertIn('Harbour Light', self.said)
        self.assertIn('Found it by searching', self.said)
        self.assertEqual(self.snapshot(self.d), before)

    def test_the_scores_file_is_what_homemini_reads(self):
        self.song(1)
        self.listen(1, ago(3), cause='tap')
        self.results()
        doc = self.out('scores.json')
        self.assertEqual((doc['v'], doc['model'], doc['live'], doc['coverageFrom']), (1, 'intent-1', False, ago(3).strftime('%Y-%m-%d')))
        self.assertTrue(all(-1 <= v <= 1 for v in doc['tracks'].values()))
        self.assertEqual(ti.to_ms(doc['builtAt']), int(NOW.timestamp()) * 1000)


class DiscoveryTest(Base):
    def test_a_friday_store_pick_heard_on_the_mac_and_chosen_on_the_phone(self):
        self.song(9, artist='Marrow Coast', title='Tin Roof', added=ny(4, 2, 10))
        self.pick('Marrow Coast', 'Tin Roof', song=9)
        self.listen(9, ny(4, 2, 11), cause='tap', device='macbook', **{'from': 'store'})
        self.listen(9, ny(4, 8, 8), cause='tap')
        _, report, _ = self.results()
        self.assertEqual({w: (m['measured'], m['chose']) for w, m in report['discovery']['returns'].items()}, {'7': (1, 1), '30': (1, 1), '90': (0, 0), '180': (0, 0)})
        self.assertIsNone(report['discovery']['returns']['30']['share'])                 # one song is not a percentage
        self.assertEqual(report['discovery']['returns']['30']['says'], 'not enough yet')
        back = report['discovery']['cameBack'][0]
        self.assertEqual((back['id'], back['source'], back['firstHeard'], back['chosenAgain']), (9, 'store', '2027-04-02', '2027-04-08'))
        self.assertEqual(back['firstShown'], '2027-04-02')
        self.assertIn('Tin Roof', self.out('report.md'))

    def test_a_store_record_counts_by_its_own_link_and_never_by_its_name(self):
        for i in (8, 9):
            self.song(i, artist='Marrow Coast', title='Tin Roof', added=ny(4, 2, 10))
            self.listen(i, ny(4, 3, 9, i), cause='tap')
        self.pick('Marrow Coast', 'Tin Roof', song=9)
        self.pick('Marrow Coast', 'Tin Roof (Live)')
        store = self.results()[1]['bySource']['store']
        self.assertEqual((store['shown'], store['heard'], store['saved'], store['notLinked']), (1, 1, 1, 1))

    def test_the_recommendations_own_id_links_a_pick_with_no_save(self):
        self.song(9, added=ny(4, 2, 10))
        pid = self.pick('Marrow Coast', 'Tin Roof')
        self.pick('Somebody', 'Else')
        self.listen(9, ny(4, 2, 11), cause='tap', device='macbook', rec=pid, **{'from': 'store'})
        _, report, _ = self.results()
        self.assertEqual(report['bySource']['store']['stocked'], 2)
        self.assertEqual(report['bySource']['store']['notLinked'], 1)
        self.assertEqual(report['bySource']['store']['heard'], 1)

    def test_a_mix_song_served_over_and_over_is_not_a_return(self):
        self.song(5)
        self.mixes = [{'date': ago(d).strftime('%Y-%m-%d'), 'ids': [5]} for d in range(48, 34, -1)]
        for d in range(48, 34, -1):
            self.listen(5, ago(d, 13), cause='tap' if d % 2 else 'advance', sel='mix', **{'from': 'mix'})
        scores, report, _ = self.results()
        r = report['discovery']['returns']['30']
        self.assertEqual((r['measured'], r['chose']), (1, 0))
        self.assertEqual(scores['5'], 0)
        self.listen(5, ago(30), cause='tap', **{'from': 'mix'})                          # his own tap inside a mix is a choice
        self.assertEqual(self.results()[1]['discovery']['returns']['30']['chose'], 1)

    def served(self, sid, day, **kw):
        self.song(sid, **kw)
        self.mixes.append({'date': day.strftime('%Y-%m-%d'), 'ids': [sid]})

    def test_the_thirtieth_new_york_day_is_in_and_the_next_is_not(self):
        self.served(1, ny(3, 1)), self.served(2, ny(3, 1))
        for i in (1, 2):
            self.listen(i, ny(3, 1, 9, i))
        self.listen(1, ny(3, 31, 23, 30), cause='tap')
        self.listen(2, ny(4, 1, 0, 30), cause='tap')
        _, report, _ = self.results()
        self.assertEqual((report['discovery']['returns']['30']['measured'], report['discovery']['returns']['30']['chose']), (2, 1))
        self.assertEqual(report['discovery']['returns']['90']['chose'], 2)

    def test_a_window_still_open_is_not_measured(self):
        self.served(1, ago(30)), self.served(2, ago(31))
        self.listen(1, ago(30)), self.listen(2, ago(31))
        r = self.results()[1]['discovery']['returns']['30']
        self.assertEqual((r['measured'], r['tooYoung']), (1, 1))

    def test_the_same_sitting_is_not_a_return(self):
        self.served(1, ago(50))
        self.listen(1, ago(50, 9)), self.listen(1, ago(50, 9, 10), cause='replay')
        self.assertEqual(self.results()[1]['discovery']['returns']['30']['chose'], 0)
        self.listen(1, ago(50, 18), cause='tap')
        self.assertEqual(self.results()[1]['discovery']['returns']['30']['chose'], 1)

    def test_one_return_one_source(self):
        self.served(1, ago(60))
        self.ledger.append({'ts': iso(ago(50)), 'surface': 'strip', 'verdict': 'shown', 'key': {'trackId': 1, 'playlistId': 'p'}})
        self.listen(1, ago(49), sel='song', **{'from': 'suggestions'}), self.listen(1, ago(40), cause='tap')
        _, report, _ = self.results()
        self.assertEqual((report['bySource']['mix']['chose30'], report['bySource']['suggestions']['chose30']), (0, 1))   # where he heard it
        self.assertEqual(report['discovery']['cameBack'][0]['alsoShownBy'], ['mix'])

    def came(self):
        r = self.results()[1]
        return [(s['id'], s['source']) for s in r['discovery']['cameBack']], r

    def test_a_list_he_never_opened_introduced_nothing(self):
        self.served(1, ago(60)), self.served(2, ago(60))
        self.listen(1, ago(55), cause='tap', **{'from': 'search'}), self.listen(1, ago(50), cause='tap', **{'from': 'search'})
        self.listen(2, ago(60, 8), cause='tap', **{'from': 'songs'}), self.listen(2, ago(60, 20)), self.listen(2, ago(50), cause='tap')
        came, r = self.came()
        self.assertEqual((came, r['discovery']['returns']['30']['measured'], r['foundHimself']), ([], 0, 2))
        self.assertEqual((r['bySource']['mix']['shown'], r['bySource']['mix']['heard']), (2, 0))

    def test_where_a_song_was_first_heard_with_no_reason_is_not_guessed(self):
        self.song(2), self.listen(2, ago(90))
        self.served(1, ago(60)), self.heard(1, ago(55), 'ipod'), self.listen(1, ago(50), cause='tap')
        came, r = self.came()
        self.assertEqual((came, r['firstHeardUnknown'], r['foundHimself']), ([], 1, 0))

    def test_what_he_took_from_it_counts_wherever_he_then_heard_it(self):
        self.song(1), self.song(2), self.song(3), self.listen(3, ago(90))
        self.ledger.append({'ts': iso(ago(60)), 'surface': 'strip', 'verdict': 'accept', 'key': {'trackId': 1, 'playlistId': 'p'}})
        self.act('add', 2, ago(60), **{'from': 'suggestions'})
        for i in (1, 2):
            self.listen(i, ago(58, 9, i), sel='playlist', **{'from': 'playlist'}), self.listen(i, ago(50, 9, i), cause='tap')
        self.assertEqual(sorted(self.came()[0]), [(1, 'suggestions'), (2, 'suggestions')])
        self.ledger = []
        self.usage = [e for e in self.usage if e['name'] != 'listen.act']
        self.assertEqual(sorted(self.came()[0]), [(1, 'suggestions'), (2, 'suggestions')])      # kept

    def test_a_tape_is_a_mix_only_when_the_app_made_it(self):
        self.song(1), self.song(2)
        self.listen(1, ago(60), sel='tape', selId='ai-2027-04-02-m1', **{'from': 'mix'})
        self.listen(2, ago(60, 13), sel='tape', selId='tape-his', **{'from': 'mix'})
        for i in (1, 2):
            self.listen(i, ago(50, 9, i), cause='tap')
        self.assertEqual(self.came()[0], [(1, 'mix')])

    def test_every_door_the_app_opens_is_known(self):
        doors = [({'sel': 'mix', 'from': 'home'}, 'mix'), ({'sel': 'mix', 'from': 'dj'}, 'dj'),
                 ({'sel': 'playlist', 'selId': 'listen-more-weekly', 'from': 'playlist'}, 'weekly'), ({'sel': 'song', 'from': 'weekly'}, 'weekly'),
                 ({'sel': 'playlist', 'selId': 'jaketunes-listen-more-weekly'}, 'weekly'),
                 ({'sel': 'song', 'from': 'home', 'rec': 'gem:5'}, 'weekly'), ({'sel': 'song', 'from': 'home'}, None),
                 ({'sel': 'song', 'from': 'suggestions'}, 'suggestions'), ({'sel': 'song', 'rec': 'song:a:b'}, 'store'), ({'sel': 'song', 'from': 'search'}, None)]
        for x, want in doors:
            self.assertEqual(ti.door_of(x, {'song:a:b'}), want, x)

    def test_what_he_already_had_is_a_rediscovery(self):
        self.served(1, ago(60), plays=12), self.served(2, ago(60), plays=1), self.served(3, ago(60))
        self.heard(1, ago(300))
        self.heard(2, ago(65))
        for i in (1, 2, 3):
            self.listen(i, ago(60, 13, i)), self.listen(i, ago(50, 13, i), cause='tap')
        _, report, _ = self.results()
        self.assertEqual((report['discovery']['returns']['30']['measured'], report['rediscovery']['returns']['30']['measured']), (1, 1))
        self.assertEqual(report['alreadyInRotation'], 1)

    def test_a_song_he_had_before_a_delete_is_not_new(self):
        self.song(9, added=ny(4, 2, 10))
        self.pick('Marrow Coast', 'Tin Roof', song=9)
        self.heard(9, ny(1, 5), 'laptop')                              # the history joins by name: the same song, an older copy
        self.listen(9, ny(4, 3), cause='tap')
        self.assertEqual(self.results()[1]['discovery']['returns']['30']['measured'], 0)

    def test_a_play_with_no_reason_is_reported_as_unknown(self):
        self.served(1, ago(60))
        self.listen(1, ago(60))
        self.heard(1, ago(45), 'ipod')
        r = self.results()[1]['discovery']['returns']['30']
        self.assertEqual((r['chose'], r['unknown']), (0, 1))

    def test_nothing_from_before_the_capture_began_is_measured(self):
        self.served(1, ago(50)), self.song(2)
        self.heard(1, ago(50), 'laptop')
        self.listen(2, ago(40), sel='album')
        _, report, _ = self.results()
        self.assertEqual(report['discovery']['returns']['30']['measured'], 0)
        self.assertEqual(report['discovery']['beforeCapture'], 1)

    def test_enough_songs_give_a_percentage(self):
        for i in range(1, 25):
            self.served(i, ago(60))
            self.listen(i, ago(60, 9, i))
            if i % 4 == 0:
                self.listen(i, ago(45, 9, i), cause='tap')
        _, report, _ = self.results()
        self.assertEqual(report['discovery']['returns']['30']['share'], .25)
        self.assertIn('6 of 24', self.out('report.md'))

    def test_albums_are_apart(self):
        for i in (1, 2, 3):
            self.song(i, artist='Marrow Coast', album='Salt', added=ny(4, 2, 10))
        self.pick('Marrow Coast', 'Salt', song=2, kind='album')
        a, b = self.uid(), self.uid()
        for i in (1, 2, 3):
            self.listen(i, ny(4, 2, 12, 5 * i), cause='tap' if i == 1 else 'advance', sel='album', pick=a)
            self.listen(i, ny(4, 9, 12, 5 * i), cause='tap' if i == 1 else 'advance', sel='album', pick=b)
        _, report, _ = self.results()
        r = report['albums']['returns']['30']
        self.assertEqual((r['measured'], r['chose']), (1, 1))
        self.assertEqual(report['discovery']['returns']['30']['measured'], 0)

    def test_what_was_shown_is_kept_after_the_cache_forgets(self):
        self.served(1, ago(60))
        self.listen(1, ago(60)), self.listen(1, ago(50), cause='tap')
        self.results()
        self.mixes = []
        self.assertEqual(self.results()[1]['discovery']['returns']['30']['chose'], 1)
        self.assertEqual(len(self.out('recommended.jsonl')), 1)
        self.songs[1]['dateAdded'] = iso(ago(20))                      # the id now belongs to another song
        self.assertEqual(self.results()[1]['discovery']['returns']['30']['measured'], 0)

    def test_the_stages_of_one_song(self):
        self.served(1, ago(200))
        self.listen(1, ago(199)), self.act('add', 1, ago(198)), self.act('star', 1, ago(190))
        self.songs[1].update(rating=5, starredAt=str(int(ago(190).timestamp() * 1000)))
        self.listen(1, ago(80), cause='tap')
        _, report, _ = self.results()
        s = report['discovery']['cameBack'][0]
        self.assertEqual((s['saved'], s['starred']), (ago(198).strftime('%Y-%m-%d'), ago(190).strftime('%Y-%m-%d')))
        self.assertTrue(s['stillChosenMonthsLater'])
        self.assertEqual((report['discovery']['returns']['90']['chose'], report['discovery']['returns']['180']['chose']), (0, 1))


class JudgingTest(Base):
    def world(self, n=240, days=150):
        """Half the songs are ones he comes back to by hand; plays are spread evenly."""
        for i in range(1, n + 1):
            self.song(i, artist=f'Act {i % 30}', album=f'LP {i % 60}')
        for d in range(days, 0, -1):
            for k in range(20):
                i = 1 + (d * 37 + k * 11) % n
                liked = i % 2 == 0
                self.listen(i, ago(d, 9 + k % 12, k), cause='tap' if liked and (d + k) % 3 else 'advance',
                            end='finished' if liked or (d + k) % 4 else 'skip', heard=None if liked or (d + k) % 4 else 40)
        self.state = {'v': 1, 'promoted': False, 'tracks': {str(i): [round(.3 + (i % 7) / 20, 3), .5, 0] for i in range(1, n + 1)}}

    def test_without_numpy_a_gate_says_it_cannot_grade(self):
        self.world(60, 40)
        with mock.patch.object(ti, 'load_engine', side_effect=ImportError('No module named numpy')):
            _, report, _ = self.results()
        self.assertEqual({g['says'] for g in report['gates']['each'].values()}, {'cannot grade'})
        self.assertFalse(report['gates']['clearsAll'])

    def test_the_quiz_that_closed_cannot_grade_and_is_never_a_pass(self):
        self.world()
        _, report, _ = self.results()
        g = report['gates']['each']
        self.assertEqual(g['quiz']['says'], 'cannot grade')
        self.assertEqual(g['strip']['says'], 'cannot grade')
        self.assertIn(g['holdout']['says'], ('cleared', 'failed'), g)
        self.assertFalse(report['gates']['clearsAll'])
        self.assertIn('cannot grade', self.out('report.md'))

    def test_it_never_asks_the_engine_to_decide(self):
        self.world(60, 40)
        real = ti.load_engine

        def watched():
            te = real()
            te.decide_promotion = te.atomic_json = te.notify = mock.Mock(side_effect=AssertionError('not this script\'s to call'))
            return te
        with mock.patch.object(ti, 'load_engine', watched):
            self.assertEqual(self.results()[2]['ok'], True)

    def test_later_choices_are_predicted_from_earlier_evidence_only(self):
        self.world()
        _, report, _ = self.results()
        fold = report['later']['periods'][0]
        self.assertGreater(fold['auc']['candidate'], fold['auc']['today'])
        self.assertGreater(fold['auc']['adjustment'], .6)
        self.assertEqual(set(fold['topFifth']['candidate']), {'chosen', 'skipped', 'saved', 'artistsPer100', 'playsPerSong'})
        # What arrived after the cut was not known at the cut, whatever day it happened on.
        cut = NOW - timedelta(days=30)
        for e in self.usage:
            if e['t'] < iso(cut):
                e['rx'] = iso(ago(2))
        shutil.rmtree(self.p('work', 'intent'))
        _, report, _ = self.results()
        self.assertEqual(report['later']['says'], 'not enough yet')

    def test_todays_order_beside_the_candidates(self):
        self.world(60, 40)
        for i in (1, 2):
            self.state['tracks'][str(i)][0] = .7
        with mock.patch.object(ti, 'load_engine', side_effect=ImportError('no numpy')):
            _, report, _ = self.results()
        r = report['ranking']
        self.assertEqual(r['basis'], 'taste-state.json')
        self.assertEqual({x['id'] for x in r['today'][:2]}, {1, 2})
        self.assertEqual(r['candidate'][0]['id'], 2, r)
        self.assertEqual(json.load(open(self.p('work', 'in', 'taste-state.json'))), self.state)


if __name__ == '__main__':
    unittest.main()
