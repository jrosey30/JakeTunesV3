#!/usr/bin/env python3
"""scripts/taste-engine-nightly.sh and its one extra call (Brief 278): off, nothing of it runs and
nothing is written; on and broken, the night's exit code is still the engine's. A scratch home, a
stand-in node, git and engine. No network, no launchd, no real library.

Run: /usr/bin/python3 scripts/tests/test_taste_nightly_intent.py
"""
import json
import os
import shutil
import stat
import subprocess
import tempfile
import unittest

SCRIPTS = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NIGHTLY = os.environ.get('TASTE_NIGHTLY_SH') or os.path.join(SCRIPTS, 'taste-engine-nightly.sh')


class NightlyTest(unittest.TestCase):
    def setUp(self):
        self.h = tempfile.mkdtemp(prefix='tn-')
        self.addCleanup(shutil.rmtree, self.h, True)
        for d in ('bin', 'nas', 'JakeTunesState', 'checkout/scripts', 'Library/Logs', '.config/jaketunes', 'support'):
            os.makedirs(self.p(d))
        self.put('nas/mobile-listening-log.jsonl', '{"t":"p"}\n')
        self.put('bin/git', '#!/bin/bash\nexit 0\n', True)
        # The stand-in node copies the one file the extra call asks for and notes every call.
        self.put('bin/node', f'''#!/bin/bash
echo "node $(printf %s "$2" | grep -c mobile-listening-log)" >> "{self.p("calls")}"
if printf %s "$2" | grep -q mobile-listening-log; then
  [ -n "${{NODE_BREAKS:-}}" ] && exit 1
  cp "$3/mobile-listening-log.jsonl" "$4/"
fi
exit 0
''', True)
        self.engine('0')
        self.intent('open(os.path.join(os.environ["JT_TE_WORK"], "intent", "ran"), "w").write(json.dumps({k: v for k, v in os.environ.items() if k[:3] == "JT_"}))')

    def p(self, *a):
        return os.path.join(self.h, *a)

    def put(self, name, text, run=False):
        with open(self.p(name), 'w') as f:
            f.write(text)
        if run:
            os.chmod(self.p(name), stat.S_IRWXU)

    def engine(self, code):
        self.put('checkout/scripts/taste-engine.py', f'''import os, sys
open(os.path.join(os.environ["JT_TE_STATE"], "taste-state.json"), "w").write("tonight")
print("engine ran")
sys.exit({code})
''')

    def intent(self, body):
        self.put('checkout/scripts/taste_intent.py', 'import json, os, sys, time\nprint("intent ran")\n' + body + '\n')

    def switch(self, word):
        self.put('.config/jaketunes/taste-intent-shadow', word)

    def night(self, script=NIGHTLY, **env):
        base = {k: v for k, v in os.environ.items() if k[:3] != 'JT_'}
        r = subprocess.run(['/bin/bash', script], capture_output=True, text=True, timeout=60, env={
            **base, 'HOME': self.h, 'PATH': self.p('bin') + ':/usr/bin:/bin', 'JT_NODE': self.p('bin', 'node'), 'JT_TE_UD': self.p('support'),
            'JT_TE_WORKTREE': self.p('checkout'), 'JT_NAS_STATE': self.p('nas'), 'JT_TE_NOTIFY': '0', **env})
        self.log = open(self.p('Library/Logs/jaketunes-taste-engine.log')).read()
        return r.returncode

    def files(self):
        return sorted(os.path.relpath(os.path.join(d, f), self.h) for d, dirs, fs in os.walk(self.h) for f in fs + dirs)

    def test_off_runs_nothing_and_writes_nothing(self):
        for word in (None, '', 'off', 'yes', 'On', 'on please', 'on\noff'):
            if word is not None:
                self.switch(word)
            self.assertEqual(self.night(), 0)
            self.assertNotIn('intent', self.log, word)
            self.assertFalse(os.path.exists(self.p('support/taste-engine/intent')), word)
        self.assertNotIn('node 1', open(self.p('calls')).read())

    def test_on_it_runs_once_after_the_publish_on_the_same_inputs(self):
        self.switch('on\n')
        self.assertEqual(self.night(), 0)
        env = json.load(open(self.p('support/taste-engine/intent/ran')))
        self.assertEqual(env['JT_TE_LIBRARY'], self.p('JakeTunesState/library.json'))
        self.assertEqual(env['JT_TE_WORK'], self.p('support/taste-engine'))
        self.assertEqual(env['JT_TE_STATE'], self.p('support/taste-engine/in'))
        self.assertTrue(os.path.exists(env['JT_TI_LISTENS']))
        self.assertEqual(env['JT_TE_NOTIFY'], '0')
        self.assertEqual(self.log.count('intent ran'), 1)
        self.assertLess(self.log.index('published to'), self.log.index('intent ran'))
        self.assertIn('taste intent done', self.log)

    def test_on_and_crashing_the_exit_code_is_the_engines(self):
        self.switch('on')
        self.intent('raise RuntimeError("broken")')
        for code in (0, 1, 7):
            self.engine(code)
            self.assertEqual(self.night(), code)
            self.assertIn(f'=== done (exit {code})', self.log)
        self.assertIn('taste intent FAILED (exit 1)', self.log)
        self.assertEqual(open(self.p('JakeTunesState/taste-state.json')).read(), 'tonight')

    def test_on_and_hanging_it_is_stopped(self):
        self.switch('on')
        self.intent('time.sleep(50)')
        self.assertEqual(self.night(JT_TI_TIMEOUT='2'), 0)
        self.assertIn('taste intent FAILED', self.log)

    def test_on_with_the_nas_away_it_still_runs(self):
        self.switch('on')
        self.assertEqual(self.night(NODE_BREAKS='1'), 0)
        self.assertIn('last local copy', self.log)
        self.assertIn('intent ran', self.log)

    def test_the_real_script_runs_from_the_real_wrapper(self):
        self.switch('on')
        shutil.copy(os.path.join(SCRIPTS, 'taste_intent.py'), self.p('checkout/scripts/taste_intent.py'))
        self.put('JakeTunesState/library.json', json.dumps({'tracks': [{'id': 1, 'title': 'Paper Boats', 'artist': 'The Lanterns', 'rating': 5}]}))
        self.assertEqual(self.night(), 0)
        self.assertEqual(json.load(open(self.p('support/taste-engine/intent/scores.json')))['tracks'], {'1': 0})   # a star: today's score has it
        self.assertFalse(os.path.exists(self.p('checkout/scripts/__pycache__')))


if __name__ == '__main__':
    unittest.main()
