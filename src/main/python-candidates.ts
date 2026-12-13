/**
 * Where to look for a Python on a Mac, and which one does which job (pure; platform.ts probes
 * each for librosa and mutagen, see choosePythons).
 *
 * 2026-12-12: a Homebrew update moved `python3` to a brand-new 3.15 with none of the app's packages,
 * so no candidate had librosa and the tag writer fell back to bare `python3`, which had no mutagen:
 * every import and a concert's merged file came out with no names inside. The previous Homebrew
 * Pythons stay installed (with their packages) as versioned kegs, so they are tried too, newest
 * first, after the usual three.
 */
export const HOMEBREW_OPT = '/opt/homebrew/opt'

const USUAL = [
  '/opt/homebrew/bin/python3',  // Apple Silicon Homebrew
  '/usr/local/bin/python3',     // Intel Homebrew or python.org
  '/usr/bin/python3',           // macOS system Python (Xcode-bundled)
]

/** `kegs`: the names in /opt/homebrew/opt; `exists`: is this file there. */
export function pythonCandidatesMac(kegs: readonly string[], exists: (path: string) => boolean): string[] {
  const versions = kegs
    .map((k) => /^python@(\d+)\.(\d+)$/.exec(k))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ major: Number(m[1]), minor: Number(m[2]) }))
    .sort((a, b) => b.major - a.major || b.minor - a.minor)
  const versioned = versions
    .map((v) => `${HOMEBREW_OPT}/python@${v.major}.${v.minor}/bin/python${v.major}.${v.minor}`)
    .filter(exists)
  return [...USUAL, ...versioned]
}

/** What a Python can import, of the two modules the app needs. */
export interface PythonModules { librosa: boolean; mutagen: boolean }

/**
 * The probe each candidate runs (`python -c MODULE_PROBE`). mutagen first and flushed, so a
 * librosa import cut off by the timeout still tells us about mutagen. A real import, not
 * find_spec: an installed librosa that can't load (a numpy mismatch) must not count.
 */
export const MODULE_PROBE = [
  'import sys',
  'for m in ("mutagen", "librosa"):',
  '    try:',
  '        __import__(m); ok = 1',
  '    except Exception:',
  '        ok = 0',
  '    print(m, ok, flush=True)',
].join('\n')

/** Reads MODULE_PROBE's output; anything it doesn't recognise counts as missing. */
export function parseModuleProbe(stdout: string): PythonModules {
  const seen = new Map<string, boolean>()
  for (const line of stdout.split('\n')) {
    const m = /^(mutagen|librosa) ([01])$/.exec(line.trim())
    if (m) seen.set(m[1], m[2] === '1')
  }
  return { librosa: seen.get('librosa') === true, mutagen: seen.get('mutagen') === true }
}

/**
 * Which Python does which job (pure; platform.ts probes for real).
 *
 * 2026-12-13: the first candidate with librosa was Xcode's /usr/bin/python3, which had no
 * mutagen. It became the one Python for everything, the tag writer died with "No module named
 * 'mutagen'", and imports and a concert's Full Set came out with no names inside, while a
 * Homebrew keg further down the list had both.
 *
 *  - analysis: the first candidate with librosa AND mutagen; failing that, the first with
 *    librosa (audio analysis still works); null when none has librosa.
 *  - tags: the first candidate with mutagen, whatever it has of librosa; null when none has it.
 *
 * Candidates are probed in order and probing stops at the first with both.
 */
export function choosePythons(
  candidates: readonly string[],
  probe: (cmd: string) => PythonModules,
): { analysis: string | null; tags: string | null } {
  let librosaOnly: string | null = null
  let tags: string | null = null
  for (const cmd of candidates) {
    const m = probe(cmd)
    if (m.mutagen && tags === null) tags = cmd
    if (m.librosa && m.mutagen) return { analysis: cmd, tags }
    if (m.librosa && librosaOnly === null) librosaOnly = cmd
  }
  return { analysis: librosaOnly, tags }
}
