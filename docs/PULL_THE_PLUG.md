# The pull-the-plug drill

It kills the crew with `kill -9` partway through real work, starts it again, and checks that it carries on.

## Try it without any keys

```sh
nvm use
npm ci
MIN_WAIT=20 MAX_WAIT=60 npm run demo:pull-the-plug   # about two minutes
npm run demo:pull-the-plug                           # kill after 2 to 8 minutes, about ten minutes
```

The demo runs the crew's own night, resume, git, GitHub, SonarQube and Tirion-runner code against a
local target of 12 made-up packages, four of which break when upgraded. npm, mocha, `gh`, SonarQube's
answers, the models and Tirion are stand-ins. Nothing leaves the machine. It opens no real pull
requests, so it proves recovery, not the upgrades themselves.

## Before a real run

- `.env` holds `GEMINI_API_KEY`, `GITHUB_TOKEN` and `SONAR_TOKEN`, and the target is cloned beside this repo.
- Run it from a normal terminal, on Node 22 (`nvm use`).
- It costs money and opens draft pull requests on the target. It never merges or closes any.

```sh
scripts/pull-the-plug.sh        # one run
scripts/pull-the-plug.sh 10     # ten runs
```

## Expected output

```text
run 1/1: killed after 214s; PASS: 1 item(s) finished before the kill
1/1 passed; logs in /tmp/pull-the-plug.abc123
```

The wait and the number of finished items differ from run to run. A run passes when:

1. the log has a `RESUME` line after the restart;
2. every item finished before the kill has a `skip` line and no new `START`;
3. no night-shift branch has two pull requests;
4. no Tirion process is left running.

With `0 item(s) finished before the kill`, check 2 had nothing to test.

## How a restart works

- `runs/state/night-<date>.json` holds the night workflow's last checkpoint. Each item saves its finished steps in `runs/state/items/` and counts its starts in `runs/state/starts/`.
- On start, the crew stops the processes the dead one left, and finds the Tirion sessions it left open in `runs/state/subagent-sessions.json`.
- The cut-off item runs again. Each step first checks for its branch, commit or pull request.
- An item cut off twice is parked for a person.
- A cut-off Tirion run reports no cost, so up to $0.45 is charged to its item.
