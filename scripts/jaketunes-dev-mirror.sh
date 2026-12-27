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
# SAFETY: current branch only, fast-forward only, NEVER a forced push, never
# a merge or a rebase, never touches uncommitted, untracked or ignored files,
# never deletes. When it can't move a branch it leaves both sides exactly as
# they are and says so (see "Saying it" below).
#
# A branch is compared with the branch of the SAME NAME on GitHub. One that
# was started from origin/main under another name is pushed under its own
# name and never pulled into.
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
#     fast-forward that would overwrite one, and keeps the file (an ignored
#     file too: that is what --no-overwrite-ignore is for).
#   - ~/nowhere-player had 20 commits GitHub never got, on a main GitHub had
#     moved. The 2026-07-26 escalation wrote "PUSH REJECTED" to the log on
#     every run, 20,081 times (8.8 MB), and exited 1, which nobody sees.
# Now a problem is one log line when it starts, one notification once it has
# lasted (three looks for commits that can't reach GitHub, a day for a pull
# that can't land), one reminder a week while it lasts, one log line when it
# ends. Nothing in between. Offline is never a problem: one log line a
# spell. A problem belongs to its branch: switching away neither hides it
# nor tells it again, and the run exits 1 while any told problem is left.
# ─────────────────────────────────────────────────────────────────────────
set -uo pipefail
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
# Never wait on a password prompt nobody can see, or on a connection that has
# stopped moving: launchd starts no second run while one hangs.
export GIT_TERMINAL_PROMPT=0 GIT_HTTP_LOW_SPEED_LIMIT=1000 GIT_HTTP_LOW_SPEED_TIME=60
LOG="$HOME/Library/Logs/jaketunes-dev-mirror.log"
STATE="$HOME/Library/Application Support/JakeTunesDevMirror"
mkdir -p "$STATE" "$(dirname "$LOG")" 2>/dev/null

NOW="${JT_NOW:-$(date +%s)}"   # JT_NOW: the tests' clock
PUSH_GRACE=600                 # commits not reaching GitHub: told on the third look
PULL_GRACE=86400               # a pull that can't land: told after a day (edits in progress are normal)
REMIND=604800                  # then once a week
LOG_MAX_BYTES=524288
LOG_KEEP_LINES=1000

ts(){ date '+%Y-%m-%d %H:%M:%S'; }
log(){ echo "$(ts) $*" >> "$LOG"; }
count_of(){ if [ "$1" -eq 1 ]; then echo "1 $2"; else echo "$1 $2s"; fi; }
# git's own words, made safe to cut and to hand to a notification: plain
# ASCII only (launchd runs this in the C locale, where a cut can split a
# letter and osascript then refuses the whole message).
plain(){ LC_ALL=C tr -cd '\11\40-\176' | cut -c1-"${1:-140}"; }

# The log used to grow without limit. Past the cap, keep its newest lines.
if [ -f "$LOG" ] && [ "$(wc -c < "$LOG" | tr -d ' ')" -gt "$LOG_MAX_BYTES" ]; then
  trimmed="${LOG:?}.trim.$$"
  if tail -n "$LOG_KEEP_LINES" "$LOG" > "$trimmed" 2>/dev/null; then mv -f "$trimmed" "$LOG"; fi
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

# One state file per repo, branch and kind of problem (push | pull | fetch).
# Three lines: when it was first seen, when Jake was last told (0 = not yet),
# the branch.
state_file(){ echo "${STATE:?}/${name:?}.$(printf '%s' "$br" | LC_ALL=C tr -c 'A-Za-z0-9._-' '_').${1:?}.stuck"; }
# The mark that this repo's offline spell has been logged.
offline_mark(){ echo "${STATE:?}/${name:?}.offline"; }
forget(){ [ -n "${1:-}" ] && [ -f "$1" ] && unlink "$1"; return 0; }

# stuck <kind> <grace-seconds> <message>     (reads $name and $br)
stuck(){
  local f grace="$2" msg="$3" first=0 told=0
  f=$(state_file "$1")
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
  printf '%s\n%s\n%s\n' "$first" "$told" "$br" > "$f"
}

# fine <kind> <message>: the problem is over. One log line, only if there was one.
fine(){
  local f
  f=$(state_file "$1")
  [ -f "$f" ] || return 0
  forget "$f"
  log "$name [$br]: $2"
}

# Did the last git command fail because there is no link? A refusal that
# names an HTTP status (a dead login is a 403) is an answer, not an outage.
is_offline(){
  grep -qiE "could not resolve host|network is unreachable|timed out|failed to connect|couldn.t connect|connection refused|no route to host|operation too slow" "$err" 2>/dev/null \
    && ! grep -q "returned error" "$err" 2>/dev/null
}
# Offline is transient: one log line a spell, never a notification.
note_offline(){
  local m
  m=$(offline_mark)
  [ -f "$m" ] && return 0
  : > "$m"
  log "$name [$br]: offline, will retry"
}
git_says(){
  local w
  w=$(grep -m1 -E "^ ! " "$err" 2>/dev/null | sed 's/^ ! //' | plain)
  [ -n "$w" ] || w=$(grep -m1 -E "^(fatal|error)" "$err" 2>/dev/null | plain)
  echo "${w:-nothing}"
}

# push_now <what is being pushed, in words>
push_now(){
  local track=""
  [ -n "$up" ] || track="-u"          # no upstream yet: this push sets it
  # shellcheck disable=SC2086
  if git push $track origin "$br" >/dev/null 2>"$err"; then
    log "$name [$br]: mirrored $1 to GitHub"
    fine push "everything here is on GitHub again"
  elif is_offline; then
    note_offline
  else
    stuck push "$PUSH_GRACE" "GitHub refused the push of $1. Until it goes through, that work exists only on this Mac. git says: $(git_says)"
  fi
}

mirror_branch(){
  local remote="refs/remotes/origin/$br" ahead behind unsaved inway firstf
  up=$(git rev-parse --abbrev-ref "@{upstream}" 2>/dev/null) || up=""

  # Always look, whatever the working tree holds: a fetch moves nothing here,
  # and without it a checkout that can't pull never learns it is behind.
  if git fetch -q origin "$br" 2>"$err"; then
    forget "$(offline_mark)"
    fine fetch "GitHub answers again"
  elif is_offline; then
    note_offline
    return 0
  elif grep -qi "couldn't find remote ref" "$err" 2>/dev/null; then
    forget "$(offline_mark)"          # GitHub answered: it has no branch of this name
    fine fetch "GitHub answers again"
  else
    forget "$(offline_mark)"
    stuck fetch "$PULL_GRACE" "this Mac can't read $name from GitHub, so it can't tell what is new there. git says: $(git_says)"
    # carry on with what the last good look saw
  fi

  if ! git rev-parse -q --verify "$remote" >/dev/null 2>&1; then
    push_now "this new branch"
    return 0
  fi
  ahead=$(git rev-list --count "$remote..HEAD" 2>/dev/null || echo 0)
  behind=$(git rev-list --count "HEAD..$remote" 2>/dev/null || echo 0)

  if [ "$ahead" -gt 0 ] && [ "$behind" -gt 0 ]; then
    # Both sides have commits the other lacks. A push would be refused and a
    # pull would need a merge or a rebase, and neither is this script's to do.
    # What matters first is whether any of it exists ONLY here: commits that
    # GitHub has under another branch are safe, and then all that is left is
    # a pull that can't land.
    unsaved=$(git rev-list --count HEAD --not --remotes=origin 2>/dev/null) || unsaved="$ahead"
    if [ "$unsaved" -gt 0 ]; then
      fine pull "nothing waiting to pull"
      stuck push "$PUSH_GRACE" "$(count_of "$unsaved" commit) on this Mac are not on GitHub and can't be pushed: GitHub's $br has $behind this Mac doesn't have. Nothing is forced or merged; it waits for your decision."
    else
      fine push "those commits are on GitHub now, under another branch"
      stuck pull "$PULL_GRACE" "$(count_of "$behind" update) from GitHub can't land on this Mac: its $br has $(count_of "$ahead" commit) of its own, safe on GitHub under another branch. Nothing is merged; it waits for your decision."
    fi
  elif [ "$behind" -gt 0 ]; then
    fine push "everything here is on GitHub"
    if [ "$up" != "origin/$br" ]; then
      :   # the branch follows something else: its owner decides what lands in it
    elif [ -n "$(git status --porcelain --untracked-files=no 2>/dev/null)" ]; then
      # Tracked files being edited: never pull under active work.
      stuck pull "$PULL_GRACE" "$(count_of "$behind" update) from GitHub can't land on this Mac yet: files here have uncommitted edits. Commit or drop them and it catches up by itself."
    elif git merge -q --ff-only --no-overwrite-ignore "$remote" 2>"$err"; then
      log "$name [$br]: pulled $(count_of "$behind" commit) from GitHub"
      fine pull "pulling again"
    elif grep -q "untracked working tree files would be overwritten" "$err" 2>/dev/null; then
      inway=$(grep -c "^	" "$err" 2>/dev/null) || inway=0
      firstf=$(grep -m1 "^	" "$err" 2>/dev/null | sed 's/^	//' | plain 120)
      stuck pull "$PULL_GRACE" "$(count_of "$behind" update) from GitHub can't land on this Mac: $(count_of "$inway" file) here that were never committed are now on GitHub too (first: $firstf). Nothing is overwritten. Move them aside and it catches up by itself."
    else
      stuck pull "$PULL_GRACE" "$(count_of "$behind" update) from GitHub can't land on this Mac. git says: $(git_says)"
    fi
  elif [ "$ahead" -gt 0 ]; then
    fine pull "nothing waiting to pull"
    push_now "$(count_of "$ahead" commit)"
  else
    fine pull "nothing waiting to pull"
    fine push "everything here is on GitHub"
  fi
  # (no-op case is intentionally silent to keep the log meaningful)
}

# Problems noted for a branch that is not checked out now. Gone branch: forget
# it. A pull or a look only matters for the branch in hand. Commits that could
# not be pushed stay a problem until some branch on GitHub has them.
sweep_other_branches(){
  local f b kind
  for f in "${STATE:?}/${name:?}".*.stuck; do
    [ -f "$f" ] || continue
    b=$(sed -n 3p "$f" 2>/dev/null)
    if [ -n "$b" ] && [ "$b" = "$br" ]; then continue; fi
    kind="${f%.stuck}"; kind="${kind##*.}"
    if [ -z "$b" ] || ! git show-ref --verify -q "refs/heads/$b" 2>/dev/null; then
      forget "$f"
    elif [ "$kind" != "push" ]; then
      forget "$f"
    elif [ "$(git rev-list --count "refs/heads/$b" --not --remotes=origin 2>/dev/null || echo 1)" -eq 0 ]; then
      forget "$f"
      log "$name [$b]: everything there is on GitHub"
    fi
  done
}

REPOS=("$HOME/JakeTunesV3" "$HOME/JakeTunesMobile" "$HOME/nowhere-player")

for r in "${REPOS[@]}"; do
  [ -d "$r/.git" ] || continue
  cd "$r" 2>/dev/null || continue
  name=$(basename "$r")
  err="$STATE/$name.stderr"
  up=""
  br=$(git branch --show-current 2>/dev/null) || br=""
  if [ -n "$br" ]; then mirror_branch; fi       # detached HEAD: nothing to mirror
  sweep_other_branches
done

# A failed run to launchd while any problem Jake was told about is still there.
EXIT_CODE=0
for f in "$STATE"/*.stuck; do
  [ -f "$f" ] || continue
  told=$(sed -n 2p "$f" 2>/dev/null)
  case "$told" in ''|*[!0-9]*) told=0 ;; esac
  if [ "$told" -gt 0 ]; then EXIT_CODE=1; fi
done
exit "$EXIT_CODE"
