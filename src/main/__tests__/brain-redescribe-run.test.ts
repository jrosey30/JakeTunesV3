/**
 * The night script (scripts/launchd/brain-redescribe-run.sh) keeps the music
 * server answering.
 *
 * 2026-12-24: with the 8 GB model loaded, homemini's music server
 * (localhost:3000) stopped answering at all, for as long as the run lasted
 * (an hour on 12-23, 111 songs). The script's guard was swap in use past
 * 12 GB; the machine was out of memory at 7.4. So the script now asks the
 * music server itself, before the run and every few seconds during it, and
 * ends the night when it is slow twice in a row.
 *
 * These run the real script. The model server, the trainer and the music
 * server's answers are stand-ins the test controls; nothing here is timed:
 * each answer comes from a list, in order.
 */
import { describe, it, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { waitFor, HUNG_MS } from './wait-for.ts'

const WRAPPER = join(import.meta.dirname, '..', '..', '..', 'scripts', 'launchd', 'brain-redescribe-run.sh')

/** curl's exit codes, which is what the script reads. */
const OK = 0, REFUSED = 7, TIMED_OUT = 28

const FAKE_OLLAMA = `
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { appendFileSync } from 'node:fs'
const ev = (s) => appendFileSync(process.env.JT_TEST_EVENTS, s + '\\n')
const port = Number(String(process.env.OLLAMA_HOST).split(':')[1])
// The stand-in for llama-server: the process that holds the model.
const runner = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
ev('runner ' + runner.pid)
createServer((req, res) => {
  let body = ''
  req.on('data', (c) => { body += c })
  req.on('end', () => {
    if (req.url === '/api/generate' && /"keep_alive":0/.test(body)) ev('unload-asked')
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{}')
  })
}).listen(port, '127.0.0.1', () => ev('serve-up ' + process.pid))
process.on('SIGTERM', () => {
  ev('serve-term')
  if (process.env.JT_TEST_LEAVE_RUNNER !== '1') runner.kill('SIGKILL')
  process.exit(0)
})
`

const FAKE_TRAINER = `
import { appendFileSync, existsSync } from 'node:fs'
const ev = (s) => appendFileSync(process.env.JT_TEST_EVENTS, s + '\\n')
ev('trainer-start ' + process.pid + ' ' + process.env.GEMMA_URL + ' ' + process.argv.slice(2).join(' '))
process.on('SIGTERM', () => {
  ev('trainer-term')
  if (process.env.JT_TEST_TRAINER_HANGS === '1') return   // a save stuck on the NAS
  ev('trainer-saved')
  process.exit(143)
})
setInterval(() => { if (existsSync(process.env.JT_TEST_DIR + '/finish')) { ev('trainer-done'); process.exit(0) } }, 20)
`

/** Answers from a list, one per call; the last one repeats. */
const FROM_LIST = (name: string, out: boolean) => `#!/bin/bash
f="$JT_TEST_DIR/${name}"
v="$(head -n 1 "$f")"
if [ "$(wc -l < "$f")" -gt 1 ]; then tail -n +2 "$f" > "$f.tmp" && mv "$f.tmp" "$f"; fi
echo "${name} $v" >> "$JT_TEST_EVENTS"
${out ? 'echo "total = 8192.00M  used = ${v}.00M  free = 100.00M  (encrypted)"' : 'exit "$v"'}
`

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer()
    s.once('error', reject)
    s.listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => resolve(port)) })
  })
}

const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }

interface Rig { dir: string; events: () => string[]; pids: () => number[]; done: Promise<{ code: number | null; out: string }>; finish: () => void; setSwap: (mb: number) => void }
const rigs: Rig[] = []

/**
 * Start the real script. `health` is what the music server answers, one per
 * look: the first look is the one before the run. `swap` is megabytes in use.
 */
async function run({ health, swap = [3000], env = {} }: { health: number[]; swap?: number[]; env?: Record<string, string> }): Promise<Rig> {
  const dir = mkdtempSync(join(tmpdir(), 'jt-redescribe-run-'))
  const eventsFile = join(dir, 'events')
  writeFileSync(eventsFile, '')
  mkdirSync(join(dir, 'repo', 'scripts'), { recursive: true })
  writeFileSync(join(dir, 'repo', 'scripts', 'brain-trainer.mjs'), FAKE_TRAINER)
  writeFileSync(join(dir, 'fake-ollama.mjs'), FAKE_OLLAMA)
  writeFileSync(join(dir, 'ollama'), `#!/bin/bash\nexec "${process.execPath}" "${join(dir, 'fake-ollama.mjs')}" "$@"\n`)
  writeFileSync(join(dir, 'health.sh'), FROM_LIST('health', false))
  writeFileSync(join(dir, 'swap.sh'), FROM_LIST('swap', true))
  for (const f of ['ollama', 'health.sh', 'swap.sh']) chmodSync(join(dir, f), 0o755)
  writeFileSync(join(dir, 'health'), health.join('\n') + '\n')
  writeFileSync(join(dir, 'swap'), swap.join('\n') + '\n')
  const child = spawn('/bin/bash', [WRAPPER, process.execPath, join(dir, 'repo'), '--redescribe-all', '--until', '06:00'], {
    env: {
      PATH: process.env.PATH ?? '', HOME: dir,
      JT_TEST_DIR: dir, JT_TEST_EVENTS: eventsFile,
      JT_REDESCRIBE_OLLAMA_BIN: join(dir, 'ollama'),
      JT_REDESCRIBE_OLLAMA_PORT: String(await freePort()),
      JT_REDESCRIBE_OLLAMA_LOG: join(dir, 'serve.log'),
      JT_REDESCRIBE_HEALTH_CMD: `/bin/bash ${join(dir, 'health.sh')}`,
      JT_REDESCRIBE_SWAP_CMD: `/bin/bash ${join(dir, 'swap.sh')}`,
      JT_REDESCRIBE_POLL_S: '0.05',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let out = ''
  child.stdout.on('data', (c) => { out += c })
  child.stderr.on('data', (c) => { out += c })
  const events = () => readFileSync(eventsFile, 'utf8').split('\n').filter(Boolean)
  const done = new Promise<{ code: number | null; out: string }>((resolve, reject) => {
    const hung = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`the script never ended.\n${out}\n${events().join('\n')}`)) }, HUNG_MS)
    child.on('close', (code) => { clearTimeout(hung); resolve({ code, out }) })
  })
  const rig: Rig = {
    dir, events, done,
    pids: () => events().map((l) => /^(?:runner|serve-up|trainer-start) (\d+)/.exec(l)).filter(Boolean).map((m) => Number(m![1])),
    finish: () => writeFileSync(join(dir, 'finish'), ''),
    setSwap: (mb) => writeFileSync(join(dir, 'swap'), `${mb}\n`),
  }
  rigs.push(rig)
  return rig
}

afterEach(() => {
  for (const r of rigs.splice(0)) {
    for (const pid of r.pids()) { try { process.kill(pid, 'SIGKILL') } catch { /* already gone */ } }
    rmSync(r.dir, { recursive: true, force: true })
  }
})

const looks = (r: Rig, code: number) => r.events().filter((l) => l === `health ${code}`).length
const has = (r: Rig, start: string) => r.events().some((l) => l.startsWith(start))
const at = (r: Rig, start: string) => r.events().findIndex((l) => l.startsWith(start))

describe('before the run: the music server is asked first', () => {
  it('slow twice in a row: nothing is started tonight', async () => {
    const r = await run({ health: [TIMED_OUT, TIMED_OUT] })
    const { code, out } = await r.done
    assert.equal(code, 0)
    assert.match(out, /music server .*not running tonight/)
    assert.equal(has(r, 'serve-up'), false, 'the model server was started')
    assert.equal(has(r, 'trainer-start'), false, 'the trainer was started')
  })

  it('one slow look is not a verdict: the second answers and the run goes ahead', async () => {
    const r = await run({ health: [TIMED_OUT, OK] })
    await waitFor(() => has(r, 'trainer-start'), 'the trainer to start')
    r.finish()
    const { code, out } = await r.done
    assert.equal(code, 0)
    assert.doesNotMatch(out, /not running tonight|ending tonight/)
  })

  it('the first look answers: no second look is spent before starting', async () => {
    const r = await run({ health: [OK] })
    await waitFor(() => has(r, 'serve-up'), 'the model server to start')
    assert.equal(at(r, 'health 0') < at(r, 'serve-up'), true)
    assert.equal(r.events().slice(0, at(r, 'serve-up')).filter((l) => l.startsWith('health')).length, 1)
    r.finish()
    await r.done
  })
})

describe('during the run: the music server is asked every few seconds', () => {
  it('slow twice in a row ends the night: the model server is stopped and the trainer saves', async () => {
    const r = await run({ health: [OK, OK, TIMED_OUT, TIMED_OUT] })
    const { code, out } = await r.done
    assert.equal(code, 0, out)
    assert.match(out, /music server .*ending tonight's run/)
    assert.match(out, /what was described is saved/)
    assert.equal(has(r, 'serve-term'), true, 'the model server was not stopped')
    assert.equal(has(r, 'trainer-saved'), true, 'the trainer was not asked to save')
    assert.equal(has(r, 'trainer-done'), false)
    for (const pid of r.pids()) await waitFor(() => !alive(pid), `process ${pid} to end`)
  })

  it('the trainer is given the script\'s own model server and its arguments', async () => {
    const r = await run({ health: [OK] })
    const line = await waitFor(() => r.events().find((l) => l.startsWith('trainer-start')), 'the trainer to start')
    assert.match(line, /http:\/\/127\.0\.0\.1:\d+\/api\/generate --redescribe-all --until 06:00$/)
    r.finish()
    await r.done
  })

  it('one slow look, then an answer, then one more: never two in a row, so the run finishes', async () => {
    const r = await run({ health: [OK, TIMED_OUT, OK, TIMED_OUT, OK] })
    await waitFor(() => looks(r, TIMED_OUT) === 2 && r.events().at(-1) === 'health 0', 'both slow looks to pass')
    r.finish()
    const { code, out } = await r.done
    assert.equal(code, 0)
    assert.doesNotMatch(out, /ending tonight/)
    assert.equal(has(r, 'trainer-done'), true)
    assert.equal(has(r, 'trainer-term'), false)
  })

  it('no music server on this machine (refused) is not "slow": the run finishes', async () => {
    const r = await run({ health: [REFUSED] })
    await waitFor(() => looks(r, REFUSED) >= 6, 'six looks')
    r.finish()
    const { code, out } = await r.done
    assert.equal(code, 0)
    assert.doesNotMatch(out, /not running tonight|ending tonight/)
    assert.equal(has(r, 'trainer-done'), true)
  })

  it('a music server that is restarting between two slow looks does not make two in a row', async () => {
    const r = await run({ health: [OK, TIMED_OUT, REFUSED, TIMED_OUT, OK] })
    await waitFor(() => looks(r, TIMED_OUT) === 2 && r.events().at(-1) === 'health 0', 'both slow looks to pass')
    r.finish()
    const { out } = await r.done
    assert.doesNotMatch(out, /ending tonight/)
  })

  it('a model process its server left behind is ended too (it holds the 8 GB)', async () => {
    const r = await run({ health: [OK, TIMED_OUT, TIMED_OUT], env: { JT_TEST_LEAVE_RUNNER: '1' } })
    await r.done
    const runner = Number(/^runner (\d+)/.exec(r.events().find((l) => l.startsWith('runner'))!)![1])
    await waitFor(() => !alive(runner), 'the left-behind model process to end')
  })

  it('a trainer whose save never returns is not waited on for ever', async () => {
    const r = await run({ health: [OK, TIMED_OUT, TIMED_OUT], env: { JT_TEST_TRAINER_HANGS: '1', JT_REDESCRIBE_SAVE_WAIT_S: '1' } })
    const { code, out } = await r.done
    assert.equal(code, 0, out)
    assert.equal(has(r, 'trainer-term'), true)
    // The memory did not wait for the save: the model server was stopped anyway.
    assert.equal(has(r, 'serve-term'), true)
    const trainer = Number(/^trainer-start (\d+)/.exec(r.events().find((l) => l.startsWith('trainer-start'))!)![1])
    await waitFor(() => !alive(trainer), 'the stuck trainer to be ended')
  })
})

describe('the swap limit is still the last line', () => {
  it('over the limit before the run: not started', async () => {
    const r = await run({ health: [OK], swap: [12500] })
    const { code, out } = await r.done
    assert.equal(code, 0)
    assert.match(out, /swap in use is 12500 MB .*not running tonight/)
    assert.equal(has(r, 'serve-up'), false)
  })

  it('over the limit during the run: ended, and the trainer saves', async () => {
    const r = await run({ health: [OK] })
    await waitFor(() => has(r, 'trainer-start'), 'the trainer to start')
    r.setSwap(12500)
    const { code, out } = await r.done
    assert.equal(code, 0, out)
    assert.match(out, /swap in use is 12500 MB .*ending tonight's run/)
    assert.equal(has(r, 'trainer-saved'), true)
  })
})

describe('a night with nothing in its way is unchanged', () => {
  it('the trainer finishes, the model is unloaded politely, and its exit code is the script\'s', async () => {
    const r = await run({ health: [OK] })
    await waitFor(() => has(r, 'trainer-start'), 'the trainer to start')
    r.finish()
    const { code, out } = await r.done
    assert.equal(code, 0)
    assert.match(out, /re-describe ended \(exit 0\)/)
    assert.equal(has(r, 'unload-asked'), true)
    assert.equal(has(r, 'trainer-term'), false)
    const serve = Number(/^serve-up (\d+)/.exec(r.events().find((l) => l.startsWith('serve-up'))!)![1])
    await waitFor(() => !alive(serve), 'the model server to end')
  })

})
