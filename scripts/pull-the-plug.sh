#!/usr/bin/env bash
# Pull-the-plug drill (docs/PLAN.md Step 4): start the crew, kill -9 it, restart it, check.
# Without --demo it does real work: model calls, branches and draft pull requests on the target.
# With --demo it needs no keys and no network: see docs/PULL_THE_PLUG.md.
#
# usage: scripts/pull-the-plug.sh [--demo] [runs]
#   DRILL_ITEMS  unfinished queue items per real run (default 2)
#   MIN_WAIT, MAX_WAIT  seconds before the kill (default 120 and 480)
#   SKIP_BUILD=1  do not rebuild first
set -u
cd "$(dirname "$0")/.." || exit 2

DEMO=
if [ "${1:-}" = "--demo" ]; then
  DEMO=1
  shift
fi
RUNS=${1:-1}
ITEMS=${DRILL_ITEMS:-2}
MIN=${MIN_WAIT:-120}
MAX=${MAX_WAIT:-480}
OUT=$(mktemp -d "${TMPDIR:-/tmp}/pull-the-plug.XXXXXX") || exit 2
if [ -z "${SKIP_BUILD:-}" ]; then
  npm run build >"$OUT/build.log" 2>&1 || { echo "build failed: $OUT/build.log"; exit 2; }
fi
CONFIG=${NIGHTSHIFT_CONFIG:-nightshift.config.json}
REPO=$(node -p 'require(require("path").resolve(process.argv[1])).target.repo' "$CONFIG") || exit 2
# Each target keeps its own logs and state folders (src/config.ts runsDirFor, stateDirFor)
TARGET_RUNS=$(node --input-type=module -e '
  const { loadConfig, runsDirFor } = await import("./dist/config.js");
  const file = process.argv[1];
  console.log(runsDirFor(file, loadConfig(file).target.repo));
' "$CONFIG") || exit 2
STATE=$(node --input-type=module -e '
  const { loadConfig, stateDirFor } = await import("./dist/config.js");
  const file = process.argv[1];
  console.log(stateDirFor(file, loadConfig(file).target.repo));
' "$CONFIG") || exit 2
# The demo has 60 slow steps; paced so that the night outlasts the latest kill by about a third
STEP_MS=$((MAX * 1300 / 60))

crew() {
  if [ -n "$DEMO" ]; then
    exec node dist/demo-cli.js "$WORK" "$STEP_MS"
  fi
  NIGHTSHIFT_MAX_ITEMS=$ITEMS exec node --env-file=.env dist/main.js
}

pulls() {
  if [ -n "$DEMO" ]; then
    node dist/demo-cli.js "$WORK" --pulls
  else
    gh pr list -R "$REPO" --state all --limit 200 --json headRefName,state
  fi
}

drill() {
  local wait_s=$((MIN + RANDOM % (MAX - MIN + 1))) log="$OUT/run-$1.log" pid waited=0
  if [ -n "$DEMO" ]; then
    WORK="$OUT/demo-$1"
    RUNS_DIR="$WORK/runs"
    STATE_DIR="$RUNS_DIR/state"
  else
    WORK=$PWD
    RUNS_DIR="$WORK/$TARGET_RUNS"
    STATE_DIR="$WORK/$STATE"
  fi
  if grep -q '"finished": false' "$STATE_DIR/current-night.json" 2>/dev/null; then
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
  node dist/drill-cli.js snapshot "$RUNS_DIR" "$STATE_DIR" >"$OUT/snapshot-$1.json" || return 1
  (crew) >>"$log" 2>&1 || { echo "FAIL: the restart exited $? (see $log)"; return 1; }
  if ps -axo command= | grep -F "$STATE_DIR/tirion-results" | grep -vq grep; then
    echo "FAIL: a Tirion process is still running"
    return 1
  fi
  pulls >"$OUT/pulls-$1.json" || return 1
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
