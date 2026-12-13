/**
 * Where to look for a Python on a Mac (pure; platform.ts resolvePythonCmd tries each for librosa).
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
