#!/bin/bash
# The iPod song-list and cover tests written in Python (Brief 270, package A).
# Four of these were run by nothing until 2026-12-10, and the cover tests
# skipped their Pillow parts in CI without failing.
#
# A skipped part is a failure here: this is the one place they must all run.
set -uo pipefail
cd "$(dirname "$0")/../.."
export PYTHONDONTWRITEBYTECODE=1
PY="${PYTHON:-python3}"
fail=0
for t in test_ipod_db_fields test_master_name test_mhit_persistent_id test_ipod_artwork test_ipod_artwork_table test_ipod_artwork_classic test_device_baselines test_ipod_hash58; do
  out="$("$PY" "core/tests/$t.py" 2>&1)"; code=$?
  if [ $code -ne 0 ]; then
    echo "not ok - $t (exit $code)"; echo "$out" | tail -40; fail=1
  elif echo "$out" | grep -q "skip ("; then
    echo "not ok - $t skipped a part:"; echo "$out" | grep "skip ("; fail=1
  else
    echo "ok - $t"
  fi
done
exit $fail
