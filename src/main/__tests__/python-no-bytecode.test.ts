/**
 * No Python the app starts may write a bytecode cache.
 *
 * The app's scripts live inside its signed bundle (Contents/Resources/core).
 * One iPod sync wrote core/__pycache__/ipod_artwork.cpython-314.pyc there and
 * `codesign --verify --deep --strict` failed on the installed app and on the
 * update gate's rollback copy (2026-12-04). Every spawn / execFile / execSync
 * of Python in src/main passes `env: pythonEnv()` (python-env.ts).
 *
 * Two halves:
 *  1. pythonEnv really stops the write: a real python3 importing a module
 *     from a temp folder leaves no __pycache__ with it, and does without it
 *     (so the check can see the bug). Skipped when there is no python3.
 *  2. Source shape: every child-process call in src/main whose command names
 *     Python carries pythonEnv(). A call is "Python" when its first argument
 *     says python / PYTHON_CMD / py / librosa / .py. A wrapper that takes the
 *     command as a neutral name (`cmd`) can't be seen here, so a wrapper made
 *     only for Python names its parameter `python` (spawnPythonJson).
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pythonEnv } from '../python-env.ts'

const MAIN_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')

// ── 1. The environment ──────────────────────────────────────────────────────

describe('pythonEnv', () => {
  test('sets PYTHONDONTWRITEBYTECODE=1 and keeps the rest of the environment', () => {
    const base = { PATH: '/usr/bin', HOME: '/tmp/h', PYTHONDONTWRITEBYTECODE: '' }
    const env = pythonEnv(base)
    assert.equal(env.PYTHONDONTWRITEBYTECODE, '1')
    assert.equal(env.PATH, '/usr/bin')
    assert.equal(env.HOME, '/tmp/h')
    assert.equal(base.PYTHONDONTWRITEBYTECODE, '', 'the base is not changed')
  })

  test('defaults to a copy of this process environment', () => {
    // A shell may already set it; the app started from Finder does not.
    const had = process.env.PYTHONDONTWRITEBYTECODE
    delete process.env.PYTHONDONTWRITEBYTECODE
    try {
      const env = pythonEnv()
      assert.equal(env.PATH, process.env.PATH)
      assert.equal(env.PYTHONDONTWRITEBYTECODE, '1')
      assert.equal(process.env.PYTHONDONTWRITEBYTECODE, undefined, 'process.env is not changed')
    } finally {
      if (had !== undefined) process.env.PYTHONDONTWRITEBYTECODE = had
    }
  })

  const python = ['python3', '/usr/bin/python3'].find((p) => spawnSync(p, ['-c', 'pass']).status === 0)

  test('a real Python importing a module leaves no __pycache__ beside it', { skip: python ? false : 'no python3 here' }, () => {
    const dir = mkdtempSync(join(tmpdir(), 'jt-pyc-'))
    try {
      writeFileSync(join(dir, 'helper_mod.py'), 'VALUE = 7\n')
      writeFileSync(join(dir, 'main.py'), 'import helper_mod, sys\nprint(helper_mod.VALUE, sys.flags.dont_write_bytecode)\n')
      // Nothing inherited from the shell may decide this for us.
      const clean = { ...process.env }
      delete clean.PYTHONDONTWRITEBYTECODE
      delete clean.PYTHONPYCACHEPREFIX

      const run = spawnSync(python!, [join(dir, 'main.py')], { env: pythonEnv(clean), encoding: 'utf8' })
      assert.equal(run.status, 0, run.stderr)
      assert.equal(run.stdout.trim(), '7 1')
      assert.equal(existsSync(join(dir, '__pycache__')), false, 'pythonEnv let Python write a bytecode cache')

      // The control: without it, the same run writes one. Proves the check sees the bug.
      const control = spawnSync(python!, [join(dir, 'main.py')], { env: clean, encoding: 'utf8' })
      assert.equal(control.status, 0, control.stderr)
      assert.equal(existsSync(join(dir, '__pycache__')), true, 'the control run should write __pycache__')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

// ── 2. Every Python launch in src/main carries it ───────────────────────────

/**
 * Blank out comments, keeping every offset and newline. With blankStrings the
 * insides of quotes are blanked too (the code of a template's `${}` stays), so
 * a call named inside a string is not a call.
 */
export function stripComments(src: string, blankStrings = false): string {
  const keep = (ch: string): string => (blankStrings && ch !== '\n' ? ' ' : ch)
  let out = ''
  let i = 0
  const n = src.length
  // Stack of template-literal brace depths: we are in a `${ }` when non-empty.
  const tmpl: number[] = []
  while (i < n) {
    const c = src[i]
    const d = src[i + 1]
    if (c === '/' && d === '/') {
      while (i < n && src[i] !== '\n') { out += ' '; i++ }
      continue
    }
    if (c === '/' && d === '*') {
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { out += src[i] === '\n' ? '\n' : ' '; i++ }
      if (i < n) { out += '  '; i += 2 }
      continue
    }
    if (c === "'" || c === '"') {
      out += c; i++
      while (i < n && src[i] !== c && src[i] !== '\n') {
        if (src[i] === '\\') { out += keep(src[i]) + keep(src[i + 1] ?? ''); i += 2; continue }
        out += keep(src[i]); i++
      }
      if (i < n) { out += src[i]; i++ }
      continue
    }
    if (c === '`' || (c === '}' && tmpl.length > 0 && tmpl[tmpl.length - 1] === 0)) {
      if (c === '}') tmpl.pop()
      out += c; i++
      while (i < n && src[i] !== '`') {
        if (src[i] === '\\') { out += keep(src[i]) + keep(src[i + 1] ?? ''); i += 2; continue }
        if (src[i] === '$' && src[i + 1] === '{') { out += '${'; i += 2; tmpl.push(0); break }
        out += keep(src[i]); i++
      }
      if (i < n && src[i] === '`') { out += '`'; i++ }
      continue
    }
    if (tmpl.length > 0) {
      if (c === '{') tmpl[tmpl.length - 1]++
      else if (c === '}') tmpl[tmpl.length - 1]--
    }
    out += c; i++
  }
  return out
}

/** The text of a call from its "(" to the matching ")", or null. Comments already gone. */
function callText(src: string, open: number): string | null {
  let depth = 0
  let quote: string | null = null
  for (let i = open; i < src.length; i++) {
    const c = src[i]
    if (quote) {
      if (c === '\\') { i++; continue }
      if (c === quote) quote = null
      continue
    }
    if (c === "'" || c === '"' || c === '`') { quote = c; continue }
    if (c === '(' || c === '[' || c === '{') depth++
    else if (c === ')' || c === ']' || c === '}') {
      depth--
      if (depth === 0) return src.slice(open + 1, i)
    }
  }
  return null
}

function firstArg(args: string): string {
  let depth = 0
  for (let i = 0; i < args.length; i++) {
    const c = args[i]
    if (c === '(' || c === '[' || c === '{') depth++
    else if (c === ')' || c === ']' || c === '}') depth--
    else if (c === ',' && depth === 0) return args.slice(0, i)
  }
  return args
}

const CHILD_PROCESS_CALLS = ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync', 'fork']
const NAMES_PYTHON = /python|PYTHON_CMD|\bpy\b|librosa|\.py\b/i

export interface PythonLaunch { file: string; line: number; call: string; hasEnv: boolean }

/** Every child-process call in one file whose command names Python. */
export function pythonLaunches(file: string, source: string): PythonLaunch[] {
  const src = stripComments(source)
  const code = stripComments(source, true)
  const names = new Set(CHILD_PROCESS_CALLS)
  // Local names for a promisified execFile / exec (`const execP = promisify(execFile)`).
  for (const m of code.matchAll(/\b(?:const|let|var)\s+(\w+)\s*=\s*promisify\(\s*(?:execFile|exec)\s*\)/g)) names.add(m[1])
  // A local wrapper that forwards to one (`const bgExec = (...) => { ...; return execP(f, a, o) }`) is
  // reached through its own call, which this also reads.
  for (const m of code.matchAll(/\b(?:const|let|var)\s+(\w+)\s*=\s*\([^)]*\)\s*=>\s*\{[^}]*\breturn\s+(\w+)\(/g)) {
    if (names.has(m[2])) names.add(m[1])
  }
  const alt = [...names].map((s) => s.replace(/[$]/g, '\\$')).join('|')
  const re = new RegExp(`(?<![\\w$])(?:${alt})\\s*\\(|promisify\\(\\s*(?:execFile|exec)\\s*\\)\\s*\\(`, 'g')
  const found: PythonLaunch[] = []
  for (const m of code.matchAll(re)) {
    const before = code.slice(Math.max(0, m.index - 9), m.index)
    if (/function\s*$/.test(before)) continue // a definition, not a call
    const open = m.index + m[0].length - 1
    const args = callText(src, open)
    if (args === null) continue
    if (!NAMES_PYTHON.test(firstArg(args))) continue
    found.push({
      file,
      line: src.slice(0, m.index).split('\n').length,
      call: m[0] + args.slice(0, 80).replace(/\s+/g, ' '),
      hasEnv: /\bpythonEnv\(/.test(args),
    })
  }
  return found
}

function mainSourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    if (name === '__tests__' || name === 'node_modules') continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...mainSourceFiles(p))
    else if (/\.(ts|mts|cts|js|mjs|cjs)$/.test(name) && !/\.d\.ts$/.test(name)) out.push(p)
  }
  return out
}

describe('every Python the app starts runs without a bytecode cache', () => {
  const launches: PythonLaunch[] = []
  for (const abs of mainSourceFiles(MAIN_DIR)) {
    const rel = relative(MAIN_DIR, abs).split(sep).join('/')
    if (rel === 'python-env.ts') continue
    launches.push(...pythonLaunches(rel, readFileSync(abs, 'utf8')))
  }

  test('each spawn / execFile / execSync of Python passes env: pythonEnv()', () => {
    const missing = launches.filter((l) => !l.hasEnv)
    assert.deepEqual(
      missing.map((l) => `src/main/${l.file}:${l.line}  ${l.call}`),
      [],
      'a Python launch without env: pythonEnv() writes __pycache__ into the signed app bundle',
    )
  })

  test('the scan sees the launches we know about (it cannot pass by finding nothing)', () => {
    const files = new Set(launches.map((l) => l.file))
    for (const f of [
      'index.ts', 'platform.ts', 'tag-writer.ts', 'ipod-db-contiguity.ts',
      'ipod-activity-engine.ts', 'sync-engine/index.ts', 'ai/audio-query.ts',
    ]) assert.ok(files.has(f), `no Python launch found in src/main/${f}`)
    // 16 since Brief 270 removed the delete mirror's rewrite of an iPod's song list.
    assert.ok(launches.length >= 16, `found only ${launches.length} Python launches`)
  })
})

describe('the scanner itself', () => {
  test('flags a Python spawn with no env, in any of its shapes', () => {
    const src = [
      "const a = spawn(PYTHON_CMD ?? 'python3', [script, path])",
      "const b = spawn(...atBackgroundPriority(PYTHON_CMD ?? 'python3', [s]), { stdio: ['ignore', 'pipe', 'pipe'] })",
      "const c = spawn(pythonCmd, ['-c', PY_WORKER, dbPath])",
      'execSync(`${cmd} -c "import librosa"`, { timeout: 3000 })',
      "const execP = promisify(execFile)\nawait execP(py, ['-c', 'x'], { timeout: 1 })",
      "await promisify(execFile)('python3', ['x.py'])",
      "const run = (c, a) => { return execP(c, a) }\nrun(python, ['x'])",
    ].join('\n')
    const got = pythonLaunches('x.ts', src)
    assert.equal(got.length, 7, JSON.stringify(got, null, 1))
    assert.ok(got.every((l) => !l.hasEnv))
  })

  test('passes the same calls with env: pythonEnv(), and ignores other tools and comments', () => {
    const src = [
      "const a = spawn(PYTHON_CMD ?? 'python3', [script, path], { env: pythonEnv() })",
      "const b = spawn(...atBackgroundPriority(PYTHON_CMD ?? 'python3', [s]), {\n  stdio: ['ignore', 'pipe', 'pipe'],\n  env: pythonEnv(),\n})",
      "await execP('ffmpeg', ['-i', 'a.py'])",
      "// spawn(PYTHON_CMD ?? 'python3', [x])",
      "/* spawn('python3', [x]) */",
      "const s = 'spawn(python3, [x])'",
      'async function spawnPythonJson(python: string) {}',
    ].join('\n')
    const got = pythonLaunches('x.ts', src)
    assert.equal(got.length, 2, JSON.stringify(got, null, 1))
    assert.ok(got.every((l) => l.hasEnv))
  })

  test('a template literal with ${} does not hide what follows it', () => {
    const src = "const t = `a ${f({ x: 1 })} b`\nspawn('python3', [x])"
    const got = pythonLaunches('x.ts', src)
    assert.equal(got.length, 1)
    assert.equal(got[0].line, 2)
  })
})
