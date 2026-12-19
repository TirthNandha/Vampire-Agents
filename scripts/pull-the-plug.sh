#!/usr/bin/env bash
# Pull-the-plug drill (docs/PLAN.md Step 4): start the crew, kill -9 it, restart it, check.
# It does real work: model calls, branches and draft pull requests on the target.
#
# usage: scripts/pull-the-plug.sh [runs]
#   DRILL_ITEMS  unfinished queue items per run (default 2)
#   MIN_WAIT, MAX_WAIT  seconds before the kill (default 120 and 480)
set -u
cd "$(dirname "$0")/.." || exit 2

RUNS=${1:-1}
ITEMS=${DRILL_ITEMS:-2}
MIN=${MIN_WAIT:-120}
MAX=${MAX_WAIT:-480}
OUT=$(mktemp -d "${TMPDIR:-/tmp}/pull-the-plug.XXXXXX") || exit 2
npm run build >"$OUT/build.log" 2>&1 || { echo "build failed: $OUT/build.log"; exit 2; }
REPO=$(node -p 'require("./nightshift.config.json").target.repo') || exit 2

crew() {
  NIGHTSHIFT_MAX_ITEMS=$ITEMS exec node --env-file=.env dist/main.js
}

drill() {
  local wait_s=$((MIN + RANDOM % (MAX - MIN + 1))) log="$OUT/run-$1.log" pid waited=0
  if grep -q '"finished": false' runs/state/current-night.json 2>/dev/null; then
    echo "FAIL: a night is already unfinished; run npm run nightshift first"
    return 1
  fi
  crew >"$log" 2>&1 &
  pid=$!
  while [ "$waited" -lt "$wait_s" ] && kill -0 "$pid" 2>/dev/null; do
    sleep 1
    waited=$((waited + 1))
  done
  if ! kill -9 "$pid" 2>/dev/null; then
    echo "FAIL: the crew ended after ${waited}s, before the planned kill at ${wait_s}s (see $log)"
    return 1
  fi
  wait "$pid" 2>/dev/null
  printf 'killed after %ss; ' "$wait_s"
  node dist/drill-cli.js snapshot >"$OUT/snapshot-$1.json" || return 1
  (crew) >>"$log" 2>&1 || { echo "FAIL: the restart exited $? (see $log)"; return 1; }
  if ps -axo command= | grep -F "$PWD/runs/state/tirion-results" | grep -vq grep; then
    echo "FAIL: a Tirion process is still running"
    return 1
  fi
  gh pr list -R "$REPO" --state all --limit 200 --json headRefName,state >"$OUT/pulls-$1.json" || return 1
  node dist/drill-cli.js check "$OUT/snapshot-$1.json" "$OUT/pulls-$1.json"
}

passed=0
for ((n = 1; n <= RUNS; n++)); do
  printf 'run %d/%d: ' "$n" "$RUNS"
  if drill "$n"; then
    passed=$((passed + 1))
  fi
done
echo "$passed/$RUNS passed; logs in $OUT"
[ "$passed" -eq "$RUNS" ]
