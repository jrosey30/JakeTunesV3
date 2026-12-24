#!/bin/bash
# The nightly re-describe, on an Ollama server of its own.
#
# 2026-11-10: on homemini (16 GB) this job took 18 GB and swap went from 4 GB
# to 19 GB every night. The model is 8 GB. The other 8 GB was the model
# server's prompt cache: llama-server keeps the finished state of every prompt
# it has seen, up to 8,192 MB, in case a later prompt starts the same way.
# Every song here is a different prompt and none is ever asked twice, so the
# cache filled to its limit in about 30 songs and was never read
# ("cache state: 28 prompts, 8102 MiB" in Ollama's server.log, all night).
#
# The Ollama app's own server has no switch for it, and restarting it with a
# new environment would change it for everything else on the machine. So this
# job starts a second `ollama serve` on its own port, with the prompt cache
# off, for the length of the run, and stops it at the end. Same binary, same
# model file, same context (4,096), same sampling: only the unused cache goes.
# Measured on homemini: about 10 GB instead of 18, swap steady near 5 GB
# instead of climbing to 19.
#
# If the private server cannot start, the job does NOT fall back to the app's
# server (that is the 18 GB path). It exits 1 and says why.
#
# 2026-12-24: the music server comes first. With the model loaded, homemini's
# music server (the Mobile backend, localhost:3000) stopped answering at all:
# /healthz timed out for as long as the run lasted, an hour on 12-23 (111
# songs), so nothing could be played from homemini. The model is about 8 GB
# that cannot be paged out, on a 16 GB machine that by then had about 3 GB
# free before the run; everything else was pushed to swap, the music server
# first because nobody was using it at midnight. None of the run's guards saw
# it. Swap stood at 7.4 GB (the limits are 10 and 12). Memory pressure never
# read "critical". And "someone is listening" is written by the music server
# when it serves a song, which it no longer could.
#
# So this script asks the one thing that matters, the music server itself:
# before the run, and every JT_REDESCRIBE_POLL_S (5 s) during it. An answer
# slower than JT_REDESCRIBE_HEALTH_MAX_S (2 s; it answers in about 25 ms)
# JT_REDESCRIBE_HEALTH_LOOKS (2) times in a row means the run is not started,
# or is ended for the night: the model server is stopped first (that is the
# memory), then the trainer is told to save and leave. What it described is
# kept and the next night goes on from there. One slow look is not a verdict.
# A refused connection is not "slow": it is a machine with no music server,
# or one restarting after a deploy, and memory does not refuse connections.
#
# The older last line of defence stays: swap in use past
# JT_REDESCRIBE_HARD_SWAP_MB (12 GB) also ends the night the same way. The
# trainer's own, softer step-aside is at 10 GB.
#
# Usage: brain-redescribe-run.sh <node> <repo> [trainer args...]
set -u

NODE_BIN="${1:?node path}"; REPO_DIR="${2:?repo dir}"; shift 2
PORT="${JT_REDESCRIBE_OLLAMA_PORT:-11436}"
OLLAMA_BIN="${JT_REDESCRIBE_OLLAMA_BIN:-/Applications/Ollama.app/Contents/Resources/ollama}"
SERVE_LOG="${JT_REDESCRIBE_OLLAMA_LOG:-$HOME/Library/Logs/jaketunes-brain-redescribe-ollama.log}"

HARD_SWAP_MB="${JT_REDESCRIBE_HARD_SWAP_MB:-12000}"
# Whole megabytes of swap in use, or nothing when it cannot be read.
swap_used_mb() { ${JT_REDESCRIBE_SWAP_CMD:-/usr/sbin/sysctl -n vm.swapusage} 2>/dev/null | sed -nE 's/.*used = ([0-9]+)(\.[0-9]+)?M.*/\1/p'; }

HEALTH_URL="${JT_REDESCRIBE_HEALTH_URL:-http://127.0.0.1:3000/healthz}"
HEALTH_MAX_S="${JT_REDESCRIBE_HEALTH_MAX_S:-2}"
HEALTH_LOOKS="${JT_REDESCRIBE_HEALTH_LOOKS:-2}"
POLL_S="${JT_REDESCRIBE_POLL_S:-5}"
SAVE_WAIT_S="${JT_REDESCRIBE_SAVE_WAIT_S:-30}"
# One look at the music server: ok (it answered in time, whatever it said),
# slow (no answer in HEALTH_MAX_S), or none (nothing is listening there).
# JT_REDESCRIBE_HEALTH_CMD stands in for curl in tests; its exit code is read
# as curl's (0 answered, 28 timed out).
music_server() {
  if [ -n "${JT_REDESCRIBE_HEALTH_CMD:-}" ]; then $JT_REDESCRIBE_HEALTH_CMD >/dev/null 2>&1
  else curl -s -o /dev/null -m "$HEALTH_MAX_S" "$HEALTH_URL" >/dev/null 2>&1
  fi
  case $? in 0) echo ok ;; 28) echo slow ;; *) echo none ;; esac
}
# A wait a signal can cut short.
nap() { sleep "$1" & wait $!; }

say() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) [brain-redescribe-run] $*"; }

sw="$(swap_used_mb)"
if [ -n "$sw" ] && [ "$sw" -gt "$HARD_SWAP_MB" ]; then
  say "swap in use is ${sw} MB (limit ${HARD_SWAP_MB}): not running tonight"
  exit 0
fi
slow=0
while [ "$(music_server)" = slow ]; do
  slow=$((slow + 1))
  if [ "$slow" -ge "$HEALTH_LOOKS" ]; then
    say "the music server took over ${HEALTH_MAX_S} s to answer, ${slow} looks in a row, before anything was loaded: not running tonight"
    exit 0
  fi
  nap "$POLL_S"
done
if [ ! -x "$OLLAMA_BIN" ]; then
  say "no ollama at $OLLAMA_BIN: not running (the app's server would take 18 GB)"
  exit 1
fi
if curl -fs -m 3 "http://127.0.0.1:$PORT/api/version" >/dev/null 2>&1; then
  say "port $PORT already answers: another run is using it, not starting a second"
  exit 1
fi

# One night's server log is enough (it logs every token at this verbosity).
: > "$SERVE_LOG"
OLLAMA_HOST="127.0.0.1:$PORT" \
OLLAMA_NUM_PARALLEL=1 \
OLLAMA_MAX_LOADED_MODELS=1 \
LLAMA_ARG_CACHE_RAM=0 \
  "$OLLAMA_BIN" serve >> "$SERVE_LOG" 2>&1 &
SERVE_PID=$!

SERVE_GONE=0
stop_server() {
  [ "$SERVE_GONE" = 1 ] && return
  curl -s -m 10 "http://127.0.0.1:$PORT/api/generate" \
    -d "{\"model\":\"${GEMMA_MODEL:-gemma4:12b}\",\"keep_alive\":0}" >/dev/null 2>&1
  kill "$SERVE_PID" 2>/dev/null
  wait "$SERVE_PID" 2>/dev/null
  SERVE_GONE=1
}
# The memory back, now: no polite unload first (on a machine out of memory
# that call can take its whole 10 s). The server is told to stop, given 10 s,
# then killed; and the model process it started (llama-server, which is what
# holds the 8 GB) is killed too if the server left it behind.
free_model_now() {
  [ "$SERVE_GONE" = 1 ] && return
  local kids k parent
  kids="$(pgrep -P "$SERVE_PID" 2>/dev/null)"
  kill "$SERVE_PID" 2>/dev/null
  for _ in $(seq 1 100); do
    kill -0 "$SERVE_PID" 2>/dev/null || break
    sleep 0.1
  done
  kill -9 "$SERVE_PID" 2>/dev/null
  wait "$SERVE_PID" 2>/dev/null
  for k in $kids; do
    parent="$(ps -o ppid= -p "$k" 2>/dev/null | tr -d ' ')"
    # Still there, and still ours: its parent is gone (1) or was our server.
    if [ "$parent" = 1 ] || [ "$parent" = "$SERVE_PID" ]; then kill -9 "$k" 2>/dev/null; fi
  done
  SERVE_GONE=1
}
trap 'stop_server' EXIT
trap 'exit 143' TERM INT

up=0
for _ in $(seq 1 30); do
  if curl -fs -m 2 "http://127.0.0.1:$PORT/api/version" >/dev/null 2>&1; then up=1; break; fi
  kill -0 "$SERVE_PID" 2>/dev/null || break
  sleep 1
done
if [ "$up" != 1 ]; then
  say "the private ollama server did not come up on port $PORT (see $SERVE_LOG): not running"
  exit 1
fi
say "private ollama server up on 127.0.0.1:$PORT (pid $SERVE_PID), prompt cache off"

GEMMA_URL="http://127.0.0.1:$PORT/api/generate" "$NODE_BIN" "$REPO_DIR/scripts/brain-trainer.mjs" "$@" &
JOB_PID=$!
trap 'kill "$JOB_PID" 2>/dev/null; wait "$JOB_PID" 2>/dev/null; exit 143' TERM INT
ended=""
slow=0
while kill -0 "$JOB_PID" 2>/dev/null; do
  sw="$(swap_used_mb)"
  if [ -n "$sw" ] && [ "$sw" -gt "$HARD_SWAP_MB" ]; then
    ended="swap in use is ${sw} MB (limit ${HARD_SWAP_MB})"
    break
  fi
  if [ "$(music_server)" = slow ]; then slow=$((slow + 1)); else slow=0; fi
  if [ "$slow" -ge "$HEALTH_LOOKS" ]; then
    ended="the music server took over ${HEALTH_MAX_S} s to answer, ${slow} looks in a row"
    break
  fi
  nap "$POLL_S"
done
if [ -n "$ended" ]; then
  say "${ended}: ending tonight's run"
  # The trainer is told to stop (it saves what it described and leaves) and,
  # without waiting for that, the model server is stopped: that is the memory.
  # A save that does not return (the staged file is on the NAS) is not waited
  # on for ever.
  kill "$JOB_PID" 2>/dev/null
  free_model_now
  waited=0
  while kill -0 "$JOB_PID" 2>/dev/null; do
    if [ "$waited" -ge "$((SAVE_WAIT_S * 10))" ]; then
      say "the trainer did not leave in ${SAVE_WAIT_S} s: killing it (its last save stands)"
      kill -9 "$JOB_PID" 2>/dev/null
      break
    fi
    sleep 0.1
    waited=$((waited + 1))
  done
  wait "$JOB_PID" 2>/dev/null
  say "re-describe ended for the night; what was described is saved and the next night goes on"
  exit 0
fi
wait "$JOB_PID"
rc=$?
say "re-describe ended (exit $rc)"
exit "$rc"
