#!/bin/bash
# ─────────────────────────────────────────────────────────────────────────
# Continuous dev mirror (2026-07-09) — keeps the laptop DISPOSABLE.
#
# Jake's goal: "absolutely not store anything on my laptop even if I make
# 99.99% of my edits/fixes/builds here." This makes it true for CODE: every
# committed change is auto-pushed to GitHub (and thus reachable on homemini)
# within the interval, and every commit on GitHub is pulled here, so nothing
# UNIQUE is ever trapped on the laptop and the laptop never runs old code.
#
# SAFETY: current branch only, fast-forward only, NEVER --force, never a
# merge or a rebase, never touches uncommitted or untracked files, never
# deletes. When it can't move a branch it leaves both sides exactly as they
# are and says so (see "Saying it" below).
#
# NOTE: only COMMITTED work mirrors.
#
# Runs via launchd com.jaketunes.dev-mirror (every 5 min + at load).
# Installed copy: ~/.local/bin/jaketunes-dev-mirror.sh (copy this file there).
# Tests: src/main/__tests__/dev-mirror-script.test.ts (real git, scratch HOME).
#
# Saying it (2026-12-26). Two things had gone wrong for weeks in silence:
#   - ~/JakeTunesMobile sat 427 commits behind GitHub. The pull waited for a
#     checkout with nothing untracked, that checkout always holds untracked
#     planning docs, and a skipped pull wrote nothing. The MacBook's launchd
#     jobs run their scripts from that checkout, so merged fixes never
#     arrived. Untracked files no longer hold a pull: git itself refuses a
#     fast-forward that would overwrite one, and keeps the file.
#   - ~/nowhere-player had 20 commits GitHub never got, on a main GitHub had
#     moved. The 2026-07-26 escalation wrote "PUSH REJECTED" to the log on
#     every run, 20,081 times (8.8 MB), and exited 1, which nobody sees.
# Now a problem is one log line when it starts, one notification once it has
# lasted (three looks for commits that can't reach GitHub, a day for a pull
# that can't land), one reminder a week while it lasts, one log line when it
# ends. Nothing in between. Offline is never a problem: one log line.
# ─────────────────────────────────────────────────────────────────────────
set -uo pipefail
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
LOG="$HOME/Library/Logs/jaketunes-dev-mirror.log"
STATE="$HOME/Library/Application Support/JakeTunesDevMirror"
mkdir -p "$STATE" "$(dirname "$LOG")" 2>/dev/null

NOW="${JT_NOW:-$(date +%s)}"   # JT_NOW: the tests' clock
PUSH_GRACE=600                 # commits not reaching GitHub: told on the third look
PULL_GRACE=86400               # a pull that can't land: told after a day (edits in progress are normal)
REMIND=604800                  # then once a week
LOG_MAX_BYTES=524288
LOG_KEEP_LINES=1000
EXIT_CODE=0

ts(){ date '+%Y-%m-%d %H:%M:%S'; }
log(){ echo "$(ts) $*" >> "$LOG"; }
count_of(){ if [ "$1" -eq 1 ]; then echo "1 $2"; else echo "$1 $2s"; fi; }

# The log used to grow without limit. Past the cap, keep its newest lines.
if [ -f "$LOG" ] && [ "$(wc -c < "$LOG" | tr -d ' ')" -gt "$LOG_MAX_BYTES" ]; then
  tail -n "$LOG_KEEP_LINES" "$LOG" > "$LOG.trim.$$" 2>/dev/null && mv -f "$LOG.trim.$$" "$LOG"
  rm -f "$LOG.trim.$$" 2>/dev/null
fi

# A macOS notification. The words go in as arguments, so nothing in a branch
# or file name is read as AppleScript. JT_MIRROR_NOTIFY_CMD: the tests' stand-in.
notify(){
  if [ -n "${JT_MIRROR_NOTIFY_CMD:-}" ]; then
    "$JT_MIRROR_NOTIFY_CMD" "$1" "$2" >/dev/null 2>&1 || true
    return 0
  fi
  /usr/bin/osascript -e 'on run argv' \
    -e 'display notification (item 2 of argv) with title (item 1 of argv)' \
    -e 'end run' "$1" "$2" >/dev/null 2>&1 || true
}

# stuck <kind> <grace-seconds> <message>     (reads $name and $br)
# The state file holds two lines: when the problem was first seen, when Jake
# was last told (0 = not yet).
stuck(){
  local f="$STATE/$name.$1.stuck" grace="$2" msg="$3" first=0 told=0
  if [ -f "$f" ]; then { read -r first; read -r told; } < "$f" 2>/dev/null; fi
  case "$first" in ''|*[!0-9]*) first=0 ;; esac
  case "$told" in ''|*[!0-9]*) told=0 ;; esac
  if [ "$first" -eq 0 ]; then
    first="$NOW"
    log "$name [$br]: $msg"
  fi
  if [ "$told" -eq 0 ] && [ $((NOW - first)) -ge "$grace" ]; then
    told="$NOW"
    log "$name [$br]: told Jake: $msg"
    notify "JakeTunes mirror" "$name: $msg"
  elif [ "$told" -gt 0 ] && [ $((NOW - told)) -ge "$REMIND" ]; then
    told="$NOW"
    log "$name [$br]: reminded Jake: $msg"
    notify "JakeTunes mirror" "$name: $msg"
  fi
  printf '%s\n%s\n' "$first" "$told" > "$f"
  if [ "$told" -gt 0 ]; then EXIT_CODE=1; fi
}

# fine <kind> <message>: the problem is over. One log line, only if there was one.
fine(){
  local f="$STATE/$name.$1.stuck"
  [ -f "$f" ] || return 0
  rm -f "$f"
  log "$name [$br]: $2"
}

REPOS=("$HOME/JakeTunesV3" "$HOME/JakeTunesMobile" "$HOME/nowhere-player")

for r in "${REPOS[@]}"; do
  [ -d "$r/.git" ] || continue
  cd "$r" 2>/dev/null || continue
  br=$(git branch --show-current 2>/dev/null) || continue
  [ -n "$br" ] || continue                      # detached HEAD — skip
  name=$(basename "$r")
  err="$STATE/$name.stderr"

  if ! git rev-parse -q --verify "@{upstream}" >/dev/null 2>&1; then
    # no upstream configured for this branch — establish it + push
    if git push -u origin "$br" >/dev/null 2>"$err"; then log "$name [$br]: pushed + set upstream"; fi
    continue
  fi

  # Always look, whatever the working tree holds: a fetch moves nothing here,
  # and without it a checkout that can't pull never learns it is behind.
  git fetch -q origin "$br" 2>"$err" || true
  ahead=$(git rev-list --count "@{upstream}..HEAD" 2>/dev/null || echo 0)
  behind=$(git rev-list --count "HEAD..@{upstream}" 2>/dev/null || echo 0)

  if [ "$ahead" -gt 0 ] && [ "$behind" -gt 0 ]; then
    # Both sides have commits the other lacks. A push would be refused and a
    # pull would need a merge or a rebase, and neither is this script's to do.
    fine pull "nothing waiting to pull"
    stuck push "$PUSH_GRACE" "$(count_of "$ahead" commit) on this Mac are not on GitHub and can't be pushed: GitHub's $br has $behind this Mac doesn't have. Nothing is forced or merged; it waits for your decision."
  elif [ "$behind" -gt 0 ]; then
    fine push "everything here is on GitHub"
    if [ -n "$(git status --porcelain --untracked-files=no 2>/dev/null)" ]; then
      # Tracked files being edited: never pull under active work.
      stuck pull "$PULL_GRACE" "$(count_of "$behind" update) from GitHub can't land on this Mac yet: files here have uncommitted edits. Commit or drop them and it catches up by itself."
    elif git merge -q --ff-only "@{upstream}" 2>"$err"; then
      log "$name [$br]: pulled $(count_of "$behind" commit) from GitHub"
      fine pull "pulling again"
    elif grep -q "untracked working tree files would be overwritten" "$err" 2>/dev/null; then
      inway=$(grep -c "^	" "$err" 2>/dev/null) || inway=0
      firstf=$(grep -m1 "^	" "$err" 2>/dev/null | sed 's/^	//' | cut -c1-120)
      stuck pull "$PULL_GRACE" "$(count_of "$behind" update) from GitHub can't land on this Mac: $(count_of "$inway" file) here that were never committed are now on GitHub too (first: $firstf). Nothing is overwritten. Move them aside and it catches up by itself."
    else
      first=$(grep -m1 -E "^(fatal|error)" "$err" 2>/dev/null | cut -c1-140)
      stuck pull "$PULL_GRACE" "$(count_of "$behind" update) from GitHub can't land on this Mac. git says: ${first:-nothing}"
    fi
  elif [ "$ahead" -gt 0 ]; then
    fine pull "nothing waiting to pull"
    offline="$STATE/$name.offline"
    if git push origin "$br" >/dev/null 2>"$err"; then
      log "$name [$br]: mirrored $(count_of "$ahead" commit) to GitHub"
      rm -f "$offline"
      fine push "everything here is on GitHub again"
    elif grep -qiE 'could not resolve host|unable to access|network is unreachable|timed out' "$err"; then
      # Offline. Genuinely transient — do not escalate, do not spam.
      if [ ! -f "$offline" ]; then : > "$offline"; log "$name [$br]: offline, will retry"; fi
    else
      why=$(grep -m1 -E "^ ! " "$err" 2>/dev/null | sed 's/^ ! //' | cut -c1-140)
      [ -n "$why" ] || why=$(grep -m1 -E "^(fatal|error)" "$err" 2>/dev/null | cut -c1-140)
      stuck push "$PUSH_GRACE" "GitHub refused $(count_of "$ahead" commit) from this Mac, so they exist only here. git says: ${why:-nothing}"
    fi
  else
    fine pull "nothing waiting to pull"
    fine push "everything here is on GitHub"
  fi
  # (no-op case is intentionally silent to keep the log meaningful)
done

exit "$EXIT_CODE"
