#!/usr/bin/env bash
# The unattended night: preflight, then the crew, restarted if it crashes. Targets run one after
# another, so a second one fills the night when the first is done.
#
# usage: scripts/night.sh [config file ...]   (default nightshift.config.json)
#   MAX_RESTARTS   per target (default 5)
#   RESTART_DELAY  seconds (default 30)
set -u
cd "$(dirname "$0")/.." || exit 2
# The project's own npm 10 and tools come first, as under npm run, even when this script is run directly
export PATH="$PWD/node_modules/.bin:$PATH"

# Keep the machine awake for as long as the night runs: caffeinate on macOS, systemd-inhibit on Linux
if [ -z "${NIGHT_AWAKE:-}" ]; then
  if command -v caffeinate >/dev/null; then
    NIGHT_AWAKE=1 exec caffeinate -dims bash scripts/night.sh "$@"
  elif command -v systemd-inhibit >/dev/null; then
    NIGHT_AWAKE=1 exec systemd-inhibit --what=idle:sleep --who=night-shift --why="the night shift is running" \
      bash scripts/night.sh "$@"
  fi
fi

MAX_RESTARTS=${MAX_RESTARTS:-5}
RESTART_DELAY=${RESTART_DELAY:-30}
BUILD_CMD=${BUILD_CMD:-npm run build}
PREFLIGHT_CMD=${PREFLIGHT_CMD:-node --env-file=.env dist/tools-cli.js preflight}
CREW_CMD=${CREW_CMD:-node --env-file=.env dist/main.js}
LOG=${SUPERVISOR_LOG:-runs/supervisor.log}
mkdir -p "$(dirname "$LOG")"

say() {
  echo "$(date '+%Y-%m-%dT%H:%M:%S%z')  $*" | tee -a "$LOG"
}

$BUILD_CMD || { say "build failed"; exit 2; }
[ "$#" -gt 0 ] || set -- nightshift.config.json

result=0
for config in "$@"; do
  export NIGHTSHIFT_CONFIG="$config"
  if ! $PREFLIGHT_CMD; then
    say "SKIP $config: preflight failed"
    result=1
    continue
  fi
  restarts=0
  say "START $config"
  while true; do
    $CREW_CMD
    status=$?
    if [ "$status" -eq 0 ]; then
      say "DONE $config"
      break
    fi
    # Already running in another terminal: do not loop trying to start a second copy
    if [ "$status" -eq 73 ]; then
      say "ALREADY RUNNING $config (check with: npm run status)"
      break
    fi
    # Stopped by a person: do not start again
    if [ "$status" -eq 130 ] || [ "$status" -eq 143 ]; then
      say "STOPPED $config"
      exit "$status"
    fi
    if [ "$restarts" -ge "$MAX_RESTARTS" ]; then
      say "GAVE UP $config after $restarts restarts (exit $status)"
      result=1
      break
    fi
    restarts=$((restarts + 1))
    say "RESTART $restarts of $config (exit $status) in ${RESTART_DELAY}s"
    sleep "$RESTART_DELAY"
  done
done
exit "$result"
