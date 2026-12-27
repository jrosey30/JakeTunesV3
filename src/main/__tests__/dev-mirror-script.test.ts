// The laptop's dev mirror (scripts/jaketunes-dev-mirror.sh, launchd every 5 min).
//
// Found 2026-12-26: ~/JakeTunesMobile was 427 commits behind GitHub for five weeks
// because the pull waited for a checkout with no untracked files, and said nothing;
// ~/nowhere-player had 20 commits GitHub never got, and the mirror wrote "PUSH
// REJECTED" to its log 20,081 times (8.8 MB) with nobody told.
//
// These run the real script with real git: a bare repo stands in for GitHub, one
// clone for another machine, one for the laptop's checkout under a scratch HOME.
// The only stand-ins are the clock (JT_NOW) and the notifier (JT_MIRROR_NOTIFY_CMD).
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// JT_DEV_MIRROR_SCRIPT=<copy>: for mutation tests (break a rule in a copy, see the test fail).
const script = process.env.JT_DEV_MIRROR_SCRIPT ?? join(import.meta.dirname, '..', '..', '..', 'scripts', 'jaketunes-dev-mirror.sh')
const MIN = 60
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const T0 = 1_800_000_000

interface World {
  home: string
  laptop: string
  elsewhere: string
  origin: string
  logPath: string
  git: (cwd: string, ...args: string[]) => string
  /** Runs the mirror once, `at` seconds after T0. */
  run: (at?: number) => { status: number | null; stderr: string }
  log: () => string[]
  notices: () => string[]
  /** A commit made on another machine and pushed to GitHub. */
  commitElsewhere: (file: string, text: string) => string
  commitOnLaptop: (file: string, text: string) => string
  done: () => void
}

function world(): World {
  const home = mkdtempSync(join(tmpdir(), 'jt-dev-mirror-'))
  const env: NodeJS.ProcessEnv = {
    HOME: home,
    PATH: process.env.PATH,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com',
  }
  const git = (cwd: string, ...args: string[]): string => {
    const r = spawnSync('git', args, { cwd, env, encoding: 'utf-8' })
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`)
    return r.stdout.trim()
  }
  const origin = join(home, 'github', 'JakeTunesMobile.git')
  const elsewhere = join(home, 'elsewhere')
  const laptop = join(home, 'JakeTunesMobile')
  mkdirSync(origin, { recursive: true })
  git(origin, 'init', '-q', '--bare', '-b', 'main')
  git(home, 'clone', '-q', origin, elsewhere)
  git(elsewhere, 'checkout', '-q', '-b', 'main')
  writeFileSync(join(elsewhere, 'README.md'), 'one\n')
  git(elsewhere, 'add', '.')
  git(elsewhere, 'commit', '-q', '-m', 'first')
  git(elsewhere, 'push', '-q', '-u', 'origin', 'main')
  git(home, 'clone', '-q', origin, laptop)

  const noticeFile = join(home, 'notices.txt')
  const notifier = join(home, 'notify.sh')
  writeFileSync(notifier, `#!/bin/bash\nprintf '%s | %s\\n' "$1" "$2" >> "${noticeFile}"\n`)
  chmodSync(notifier, 0o755)
  const logPath = join(home, 'Library', 'Logs', 'jaketunes-dev-mirror.log')
  mkdirSync(join(home, 'Library', 'Logs'), { recursive: true })

  const commit = (dir: string, file: string, text: string): string => {
    writeFileSync(join(dir, file), text)
    git(dir, 'add', '--', file)
    git(dir, 'commit', '-q', '-m', `change ${file}`)
    return git(dir, 'rev-parse', 'HEAD')
  }
  return {
    home, laptop, elsewhere, origin, logPath, git,
    run: (at = 0) => {
      const r = spawnSync('/bin/bash', [script], {
        encoding: 'utf-8',
        env: { HOME: home, GIT_CONFIG_NOSYSTEM: '1', JT_NOW: String(T0 + at), JT_MIRROR_NOTIFY_CMD: notifier },
      })
      return { status: r.status, stderr: r.stderr }
    },
    log: () => (existsSync(logPath) ? readFileSync(logPath, 'utf-8').split('\n').filter(Boolean) : []),
    notices: () => (existsSync(noticeFile) ? readFileSync(noticeFile, 'utf-8').split('\n').filter(Boolean) : []),
    commitElsewhere: (file, text) => {
      const sha = commit(elsewhere, file, text)
      git(elsewhere, 'push', '-q', 'origin', 'main')
      return sha
    },
    commitOnLaptop: (file, text) => commit(laptop, file, text),
    done: () => rmSync(home, { recursive: true, force: true, maxRetries: 3 }),
  }
}

const head = (w: World, dir: string): string => w.git(dir, 'rev-parse', 'HEAD')
const onGitHub = (w: World): string => w.git(w.origin, 'rev-parse', 'main')

describe('dev mirror', () => {
  test('a commit made on the laptop reaches GitHub', () => {
    const w = world()
    try {
      const sha = w.commitOnLaptop('a.txt', 'a\n')
      assert.equal(w.run().status, 0)
      assert.equal(onGitHub(w), sha)
      assert.deepEqual(w.notices(), [])
    } finally { w.done() }
  })

  test('files that were never committed do not hold up a pull', () => {
    const w = world()
    try {
      writeFileSync(join(w.laptop, 'my-notes.md'), 'a plan nobody committed\n')
      const sha = w.commitElsewhere('b.txt', 'b\n')
      assert.equal(w.run().status, 0)
      assert.equal(head(w, w.laptop), sha, 'the laptop has the new commit')
      assert.equal(readFileSync(join(w.laptop, 'my-notes.md'), 'utf-8'), 'a plan nobody committed\n', 'the note is untouched')
      assert.ok(w.log().some((l) => /pulled 1 commit/.test(l)), w.log().join('\n'))
    } finally { w.done() }
  })

  test('a file here that GitHub now has too: nothing is overwritten, and the log says what is in the way, once', () => {
    const w = world()
    try {
      const before = head(w, w.laptop)
      writeFileSync(join(w.laptop, 'the plan.md'), 'the laptop draft\n')
      w.commitElsewhere('the plan.md', 'the merged version\n')
      for (const at of [0, 5 * MIN, 10 * MIN, 15 * MIN]) w.run(at)
      assert.equal(head(w, w.laptop), before, 'no pull')
      assert.equal(readFileSync(join(w.laptop, 'the plan.md'), 'utf-8'), 'the laptop draft\n', 'his draft is kept')
      const said = w.log().filter((l) => /can't land/.test(l))
      assert.equal(said.length, 1, `said once, not every run:\n${w.log().join('\n')}`)
      assert.match(said[0], /JakeTunesMobile \[main\]/)
      assert.match(said[0], /1 update/)
      assert.match(said[0], /the plan\.md/, 'names the file in the way')
      assert.deepEqual(w.notices(), [], 'a pull that just started waiting is not worth a notification')
    } finally { w.done() }
  })

  test('a pull that has waited a day is one notification, then one a week, and catches up when the file moves', () => {
    const w = world()
    try {
      writeFileSync(join(w.laptop, 'plan.md'), 'draft\n')
      const sha = w.commitElsewhere('plan.md', 'merged\n')
      w.run(0)
      w.run(23 * HOUR)
      assert.deepEqual(w.notices(), [])
      assert.equal(w.run(25 * HOUR).status, 1, 'a stuck mirror is a failed run to launchd')
      assert.equal(w.notices().length, 1)
      assert.match(w.notices()[0], /JakeTunesMobile/)
      assert.match(w.notices()[0], /plan\.md/)
      for (const h of [26, 60, 120, 190]) w.run(h * HOUR)
      assert.equal(w.notices().length, 1, 'nothing more inside the week')
      w.run(25 * HOUR + 7 * DAY)
      assert.equal(w.notices().length, 2, 'the weekly reminder')

      rmSync(join(w.laptop, 'plan.md'))
      assert.equal(w.run(25 * HOUR + 7 * DAY + 5 * MIN).status, 0)
      assert.equal(head(w, w.laptop), sha, 'caught up')
      w.run(25 * HOUR + 30 * DAY)
      assert.equal(w.notices().length, 2, 'and nothing after it is fixed')
    } finally { w.done() }
  })

  test('uncommitted edits to tracked files still hold a pull, and the log says so', () => {
    const w = world()
    try {
      const before = head(w, w.laptop)
      writeFileSync(join(w.laptop, 'README.md'), 'being edited right now\n')
      w.commitElsewhere('c.txt', 'c\n')
      w.run(0)
      w.run(5 * MIN)
      assert.equal(head(w, w.laptop), before)
      assert.equal(readFileSync(join(w.laptop, 'README.md'), 'utf-8'), 'being edited right now\n')
      const said = w.log().filter((l) => /uncommitted/.test(l))
      assert.equal(said.length, 1, w.log().join('\n'))
    } finally { w.done() }
  })

  test('commits GitHub never got, on a branch GitHub has moved: never forced, said once, then weekly', () => {
    const w = world()
    try {
      const mine = w.commitOnLaptop('mine.txt', 'only on the laptop\n')
      const theirs = w.commitElsewhere('theirs.txt', 'from elsewhere\n')
      assert.equal(w.run(0).status, 0, 'a first look is not yet a failure')
      w.run(5 * MIN)
      assert.deepEqual(w.notices(), [])
      assert.equal(w.run(10 * MIN).status, 1)
      assert.equal(w.notices().length, 1, 'told on the third look')
      assert.match(w.notices()[0], /JakeTunesMobile/)
      assert.match(w.notices()[0], /1 commit/)
      assert.match(w.notices()[0], /not on GitHub/)

      for (const m of [15, 60, 180, 360]) assert.equal(w.run(m * MIN).status, 1)
      assert.equal(w.notices().length, 1, 'not again every five minutes')
      assert.ok(w.log().length <= 3, `the log does not grow while nothing changes:\n${w.log().join('\n')}`)
      assert.equal(onGitHub(w), theirs, 'GitHub is untouched: no force')
      assert.equal(head(w, w.laptop), mine, 'the laptop is untouched: no rebase, no merge')

      w.run(10 * MIN + 7 * DAY)
      assert.equal(w.notices().length, 2, 'the weekly reminder')

      // Jake's answer, by hand: keep them as a branch, take GitHub's main.
      w.git(w.laptop, 'push', '-q', 'origin', 'main:refs/heads/kept')
      w.git(w.laptop, 'reset', '-q', '--hard', 'origin/main')
      const lines = w.log().length
      assert.equal(w.run(10 * MIN + 7 * DAY + 5 * MIN).status, 0)
      assert.equal(w.log().length, lines + 1, 'one line when it ends')
      w.run(60 * DAY)
      assert.equal(w.log().length, lines + 1, 'a healthy look writes nothing')
      assert.equal(w.notices().length, 2)
    } finally { w.done() }
  })

  // Jake's answer for nowhere-player (2026-12-26): keep the 20 commits as a branch on
  // GitHub and leave the laptop's main as it is. Nothing is trapped on the laptop then,
  // so "not on GitHub" would be false; what is left is a pull that can't land.
  test('commits of its own that GitHub has under another branch are not called unsaved', () => {
    const w = world()
    try {
      const mine = w.commitOnLaptop('mine.txt', 'kept\n')
      const theirs = w.commitElsewhere('theirs.txt', 'from elsewhere\n')
      w.git(w.laptop, 'push', '-q', 'origin', 'main:refs/heads/keep/laptop-main')
      for (const m of [0, 5, 10, 60]) assert.equal(w.run(m * MIN).status, 0)
      assert.deepEqual(w.notices(), [], 'nothing is trapped on the laptop: no alarm')
      assert.ok(!w.log().some((l) => /not on GitHub/.test(l)), w.log().join('\n'))
      assert.equal(w.log().filter((l) => /can't land/.test(l)).length, 1, w.log().join('\n'))
      assert.match(w.log()[0], /safe on GitHub/)

      assert.equal(w.run(25 * HOUR).status, 1)
      assert.equal(w.notices().length, 1, 'still behind after a day: said once')
      assert.match(w.notices()[0], /can't land/)
      assert.equal(head(w, w.laptop), mine)
      assert.equal(onGitHub(w), theirs)
    } finally { w.done() }
  })

  test('a push GitHub refuses for another reason is told the same way, with what git said', () => {
    const w = world()
    try {
      const hook = join(w.origin, 'hooks', 'pre-receive')
      writeFileSync(hook, '#!/bin/bash\necho "this branch is protected" >&2\nexit 1\n')
      chmodSync(hook, 0o755)
      w.commitOnLaptop('mine.txt', 'x\n')
      w.run(0)
      w.run(5 * MIN)
      assert.deepEqual(w.notices(), [])
      assert.equal(w.run(10 * MIN).status, 1)
      assert.equal(w.notices().length, 1)
      assert.match(w.notices()[0], /refused/)
      for (const m of [15, 60, 120]) w.run(m * MIN)
      assert.equal(w.notices().length, 1)
      assert.ok(w.log().length <= 3, w.log().join('\n'))
    } finally { w.done() }
  })

  test('a file git ignores is not overwritten by a pull either', () => {
    const w = world()
    try {
      const before = head(w, w.laptop)
      appendFileSync(join(w.laptop, '.git', 'info', 'exclude'), 'secret.local\n')
      writeFileSync(join(w.laptop, 'secret.local'), 'mine\n')
      w.commitElsewhere('secret.local', 'theirs\n')
      w.run(0)
      w.run(5 * MIN)
      assert.equal(readFileSync(join(w.laptop, 'secret.local'), 'utf-8'), 'mine\n')
      assert.equal(head(w, w.laptop), before)
      const said = w.log().filter((l) => /can't land/.test(l))
      assert.equal(said.length, 1, w.log().join('\n'))
      assert.match(said[0], /secret\.local/)
    } finally { w.done() }
  })

  test('a branch started from main under its own name is pushed under that name, once, and never called diverged', () => {
    const w = world()
    try {
      w.git(w.laptop, 'checkout', '-q', '-b', 'fix/x', 'origin/main')
      assert.equal(w.git(w.laptop, 'rev-parse', '--abbrev-ref', '@{upstream}'), 'origin/main', 'the shape under test')
      const mine = w.commitOnLaptop('x.txt', 'x\n')
      const mainWas = onGitHub(w)
      assert.equal(w.run(0).status, 0)
      assert.equal(w.git(w.origin, 'rev-parse', 'fix/x'), mine, 'the branch is on GitHub')
      assert.equal(onGitHub(w), mainWas, 'main was not pushed to')

      w.commitElsewhere('m.txt', 'm\n')
      w.git(w.laptop, 'fetch', '-q', 'origin')
      for (const m of [5, 10, 15, 20]) assert.equal(w.run(m * MIN).status, 0)
      assert.deepEqual(w.notices(), [])
      assert.equal(head(w, w.laptop), mine, 'main is not pulled into the branch')
      assert.equal(w.log().length, 1, `pushed once, then quiet:\n${w.log().join('\n')}`)

      const more = w.commitOnLaptop('x.txt', 'x2\n')
      w.run(25 * MIN)
      assert.equal(w.git(w.origin, 'rev-parse', 'fix/x'), more, 'later commits follow')
    } finally { w.done() }
  })

  test('a new branch GitHub refuses is told too', () => {
    const w = world()
    try {
      const hook = join(w.origin, 'hooks', 'pre-receive')
      writeFileSync(hook, '#!/bin/bash\nexit 1\n')
      chmodSync(hook, 0o755)
      w.git(w.laptop, 'checkout', '-q', '--no-track', '-b', 'brand-new')
      w.commitOnLaptop('n.txt', 'n\n')
      w.run(0)
      w.run(5 * MIN)
      assert.deepEqual(w.notices(), [])
      assert.equal(w.run(10 * MIN).status, 1)
      assert.equal(w.notices().length, 1)
      assert.match(w.notices()[0], /refused/)
      assert.ok(w.log().length <= 2, w.log().join('\n'))
    } finally { w.done() }
  })

  test('GitHub not answering for this repo (not offline) is said after a day', () => {
    const w = world()
    try {
      w.commitElsewhere('b.txt', 'b\n')
      w.git(w.laptop, 'remote', 'set-url', 'origin', join(w.home, 'moved-away.git'))
      w.run(0)
      w.run(12 * HOUR)
      assert.deepEqual(w.notices(), [])
      assert.equal(w.log().length, 1, w.log().join('\n'))
      assert.match(w.log()[0], /can't read/)
      assert.equal(w.run(25 * HOUR).status, 1)
      assert.equal(w.notices().length, 1)

      w.git(w.laptop, 'remote', 'set-url', 'origin', w.origin)
      assert.equal(w.run(26 * HOUR).status, 0)
      assert.equal(head(w, w.laptop), onGitHub(w), 'and it catches up')
    } finally { w.done() }
  })

  test('offline is one log line per spell, never a notification, and the push goes when the link is back', () => {
    const w = world()
    try {
      const sha = w.commitOnLaptop('a.txt', 'a\n')
      const offline = (): void => { w.git(w.laptop, 'remote', 'set-url', 'origin', 'http://127.0.0.1:1/nothing-listens-here.git') }
      offline()
      for (const at of [0, DAY, 10 * DAY]) assert.equal(w.run(at).status, 0)
      assert.deepEqual(w.notices(), [])
      assert.equal(w.log().filter((l) => /offline/.test(l)).length, 1, w.log().join('\n'))

      w.git(w.laptop, 'remote', 'set-url', 'origin', w.origin)
      w.run(10 * DAY + 5 * MIN)
      assert.equal(onGitHub(w), sha)

      w.commitOnLaptop('a.txt', 'a2\n')
      offline()
      w.run(11 * DAY)
      assert.equal(w.log().filter((l) => /offline/.test(l)).length, 2, 'a new spell is said again')
    } finally { w.done() }
  })

  // All three remotes are HTTPS, and git words a refused login as "unable to access …:
  // The requested URL returned error: 403". Read as offline, it was never told.
  test('a login GitHub refuses (HTTP 403) is an answer, not offline', async () => {
    const w = world()
    const server = spawn(process.execPath, ['-e',
      "require('http').createServer((q, s) => { s.statusCode = 403; s.end() }).listen(0, '127.0.0.1', function () { console.log(this.address().port) })"])
    try {
      const port = await new Promise<string>((resolve, reject) => {
        server.stdout.once('data', (d) => resolve(String(d).trim()))
        server.once('error', reject)
      })
      w.commitOnLaptop('a.txt', 'a\n')
      w.git(w.laptop, 'remote', 'set-url', 'origin', `http://127.0.0.1:${port}/repo.git`)
      for (const m of [0, 5, 10]) w.run(m * MIN)
      assert.ok(!w.log().some((l) => /offline/.test(l)), w.log().join('\n'))
      assert.equal(w.notices().length, 1, w.log().join('\n'))
      assert.match(w.notices()[0], /refused/)
      assert.match(w.notices()[0], /403/)
    } finally { server.kill(); w.done() }
  })

  test('switching branches neither hides a told problem nor tells it twice', () => {
    const w = world()
    try {
      w.commitOnLaptop('mine.txt', 'only on the laptop\n')
      w.commitElsewhere('theirs.txt', 'from elsewhere\n')
      for (const m of [0, 5, 10]) w.run(m * MIN)
      assert.equal(w.notices().length, 1)

      w.git(w.laptop, 'checkout', '-q', '-b', 'other', 'origin/main')
      assert.equal(w.run(15 * MIN).status, 1, "main's commit is still only on the laptop")
      assert.ok(!w.log().some((l) => /everything/.test(l)), w.log().join('\n'))

      w.git(w.laptop, 'checkout', '-q', 'main')
      for (const m of [20, 25, 40]) assert.equal(w.run(m * MIN).status, 1)
      assert.equal(w.notices().length, 1, 'not told a second time')
    } finally { w.done() }
  })

  test('a problem on a branch that is gone is forgotten', () => {
    const w = world()
    try {
      w.git(w.laptop, 'checkout', '-q', '-b', 'side')
      w.git(w.laptop, 'push', '-q', '-u', 'origin', 'side')
      w.commitOnLaptop('mine.txt', 'x\n')
      w.git(w.elsewhere, 'fetch', '-q', 'origin')
      w.git(w.elsewhere, 'checkout', '-q', '-b', 'side', 'origin/side')
      writeFileSync(join(w.elsewhere, 'theirs.txt'), 'y\n')
      w.git(w.elsewhere, 'add', '.')
      w.git(w.elsewhere, 'commit', '-q', '-m', 'theirs')
      w.git(w.elsewhere, 'push', '-q', 'origin', 'side')
      for (const m of [0, 5, 10]) w.run(m * MIN)
      assert.equal(w.notices().length, 1)

      w.git(w.laptop, 'checkout', '-q', 'main')
      w.git(w.laptop, 'branch', '-q', '-D', 'side')
      assert.equal(w.run(15 * MIN).status, 0)
    } finally { w.done() }
  })

  test('the script has no command that rewrites, discards or forces', () => {
    const code = readFileSync(script, 'utf-8').split('\n').filter((l) => !/^\s*#/.test(l))
    const git = code.filter((l) => /\bgit\b/.test(l))
    for (const l of git) {
      assert.doesNotMatch(l, /--force|\bpush\b.*\s-f\b|\brebase\b|git reset|git clean|git checkout|git stash|git restore|--prune|push[^|;]*\s\+/, l)
    }
    const merges = git.filter((l) => /git merge\b/.test(l) && !/merge-base/.test(l))
    assert.ok(merges.length >= 1)
    for (const l of merges) {
      assert.match(l, /--ff-only/, l)
      assert.match(l, /--no-overwrite-ignore/, l)
    }
  })

  test('the log is kept small', () => {
    const w = world()
    try {
      const line = '2026-12-26 21:13:19 nowhere-player [main]: PUSH REJECTED 20081 runs in a row\n'
      writeFileSync(w.logPath, line.repeat(60_000) + 'the newest line\n')
      assert.ok(statSync(w.logPath).size > 4_000_000)
      w.run()
      assert.ok(statSync(w.logPath).size < 600_000, `log is ${statSync(w.logPath).size} bytes`)
      assert.equal(w.log().at(-1), 'the newest line', 'the newest lines are the ones kept')
    } finally { w.done() }
  })
})
