# Upgrade and Security Night Shift

A crew of agents on [Omega](https://github.com/future-agi/omega) that works through a repository's vulnerable and outdated npm dependencies overnight. It checks whether each vulnerability ships and is reachable, upgrades on a branch, has [Tirion](https://github.com/tirioncode/tirion) fix what breaks, and marks a pull request ready only when the tests and the SonarQube Cloud quality gate agree. It never merges. In the morning it hands you a report.

Built for the [WeMakeDevs Night Shift hackathon](https://www.wemakedevs.org/hackathons/nightshift). The first target is a fork of Express 4.17.1, [express-nightshift](https://github.com/TirthNandha/express-nightshift).

```text
## Needs you
- body-parser 1.19.0 -> 1.20.9 (high, ships) advisory PR #2: it changes what existing tests
  expect, so a person must approve it. Suggested: read the changed test lines in the PR comment
```

## Try it in two minutes, with no keys

You need Node 22.18 or newer, git and bash (macOS or Linux).

```sh
nvm use
npm ci
MIN_WAIT=20 MAX_WAIT=60 npm run demo:pull-the-plug
```

It starts the crew on a made-up local project, kills it with `kill -9`, starts it again and checks that it carried on. Details: [docs/PULL_THE_PLUG.md](docs/PULL_THE_PLUG.md).

## How it works

```mermaid
flowchart TD
  S[Scout: npm audit, outdated, ls] --> Q[Ranked queue]
  Q --> T[Triage: does it ship, is it used]
  T --> U[Upgrader: worktree and branch]
  U --> E[Tester: compare with the baseline]
  E -- new failure --> F[Fixer: Tirion, up to 3 tries]
  F --> E
  E --> D[Gatekeeper: draft PR]
  D --> G{CI and SonarQube gate}
  G -- gate fails --> X[Tirion fixes the Sonar issues once] --> G
  G -- pass --> R[PR ready]
  G -- fail or tests changed --> H[Draft, needs you]
  F -- still failing --> P[Parked with notes]
  R --> M[Reporter: morning report]
  H --> M
  P --> M
```

| Role | Kind | Job |
| --- | --- | --- |
| Scout | tool steps | Finds vulnerable and outdated packages |
| Triage | Omega agent | Reachability verdict; hands risky changes to a person, and never waits for one |
| Upgrader | tool steps | One git worktree and branch per package, within the major version |
| Tester | tool steps | Runs the tests and compares them with the recorded baseline |
| Fixer | Tirion, headless | Fixes new failures; its change is thrown away if it deletes or skips a test |
| Gatekeeper | tool steps | Draft PR, CI, SonarQube gate, ready or needs-human |
| Reporter | Omega agent | Writes the morning report |

**Omega** runs the night as a checkpointed workflow, each item as a workflow of its own whose finished steps are saved, and each Tirion call as a supervised session. Only APIs from Omega's cookbook recipes 09, 39, 41, 45 and 52 are used. **Tirion** fixes code, with read-only SonarQube tools. **SonarQube Cloud** gates every pull request.

What each role may and may not do, how the work is checked with nobody watching, and where a person comes in: [docs/CREW.md](docs/CREW.md). Long-running failure modes, fixes, feature roadmap and the full run/submission checklist: [docs/LONG_RUNNING_AGENTS_AND_ROADMAP.md](docs/LONG_RUNNING_AGENTS_AND_ROADMAP.md).

A kill at any moment is safe: on restart the crew stops left-over processes, skips finished steps, and checks for the branch, commit and pull request before making them. An item that was cut off twice is left for a person.

## Run it for real

1. `nvm use && npm ci`
2. Install Tirion, and `gh`, and run `gh auth login`.
3. `cp .env.example .env` and fill in:

   | Variable | What it is |
   | --- | --- |
   | `GEMINI_API_KEY` | Google AI Studio key, paid tier |
   | `GITHUB_TOKEN` | Fine-grained token for the target only: contents and pull requests (write), actions (read) |
   | `SONAR_TOKEN`, `SONAR_ORG` | SonarQube Cloud token and organization key |
   | `DISCORD_WEBHOOK_URL` | Optional: post the handover card, the item counts and the comic as a picture to Discord (a Slack webhook gets the text only) |
   | `RESEND_API_KEY`, `REPORT_EMAIL_TO`, `REPORT_EMAIL_FROM` | Optional: email the full report through Resend, with the comic as an inline picture |

4. The target needs CI on pull requests that runs the SonarQube scan. See [docs/OTHER_REPO.md](docs/OTHER_REPO.md).
5. Then:

| Command | What it does |
| --- | --- |
| `npm run baseline` | Records how the target's tests and audit look now |
| `npm run nightshift -- plan` | Shows the queue; costs nothing |
| `npm run preflight` | Checks everything a night needs |
| `npm run night` | The unattended night: preflight, run, restart after a crash, keep the machine awake (macOS and Linux) |
| `npm run status` | What a night is doing right now: items finished, the item in flight, spend, the last log line; safe while it runs |
| `npm run dashboard` | Live Mission Control web UI (`http://127.0.0.1:4173`) showing all projects, the 8-step Omega pipeline, Tirion sessions, spend and morning reports |
| `npm run dashboard:static` | Exports a self-contained static snapshot of the dashboard and all morning reports into `site/` for Netlify, Cloudflare Pages or GitHub Pages |
| `npm run studio` | Official local **Omega Studio** (`omega dev`) displaying the Night Shift workflow graphs and Triage/Maintainer/Reporter agents |
| `npm run night -- a.config.json b.config.json` | Several targets, one after another |
| `npm run nightshift` | One night with no supervisor; resumes an unfinished one |
| `npm run nightshift -- report` | Rebuilds the last report |
| `npm run reset` | Forgets saved nights (they are archived) |
| `npm run reset -- --close-prs` | Starts over: also closes the crew's open PRs and deletes their branches |

Logs and reports are in `runs/<date>/`: `night-shift.log`, `events.jsonl`, `morning-report.md` and `.html`.

Run these from a normal terminal, not from inside a Tirion session, whose sandbox cannot start another Tirion.

### Leave it running

```sh
npm ci && npm run preflight          # every line must say ok
nohup npm run night > runs/night.out 2>&1 &   # keeps going when the terminal closes
npm run status                       # any time, from any terminal
tail -f "$(ls -t runs/*/night-shift.log | head -1)"
```

Keep the machine on mains power with the lid open. `npm run night` holds off idle sleep itself (`caffeinate` or `systemd-inhibit`); a closed lid can still suspend a laptop. A crash restarts the crew, which carries on where it stopped. In the morning, open `runs/<date>/morning-report.html`.

To work on another repository, add its config with `npm run init-target` ([docs/OTHER_REPO.md](docs/OTHER_REPO.md)) and list it: `npm run night -- nightshift.config.json nightshift.other.config.json`. Each target keeps its own state and budget.

## Safety

- Never pushes to the target's default branch, and has no way to merge.
- Every PR starts as a draft. One that changes existing tests stays a draft.
- Tirion never sees the GitHub token. The target's tests see no secrets.
- $20 per night and $1 per item, per target. Over the item cap the item is parked; over the night cap no new items start. The caps are checked between Tirion runs, so one long run can go a little over (the most seen: $1.07).
- A fix that adds a source file or more than 40 lines of library code also stays a draft.
- Secrets are redacted from logs.

## Results so far

- [Pull-the-plug drills](notes/pull-the-plug-results.md): 10 of 10 passed on the keyless demo, plus a live `kill -9` mid-edit on a real headless Tirion `--mode build` run (`stopped 1 left-over process(es), 1 Tirion run(s) cut off`, 0 duplicate PRs).
- Real pull requests on the Express target: [express-nightshift pulls](https://github.com/TirthNandha/express-nightshift/pulls).
- SonarQube Cloud: [this repo](https://sonarcloud.io/summary/overall?id=TirthNandha_Vampires-Agents), [the target](https://sonarcloud.io/summary/overall?id=TirthNandha_express-nightshift).
- Six-hour unattended run: **not done yet**. Link its log here afterwards.

## Known limits

- npm and pnpm (including `pnpm-workspace.yaml`) projects on GitHub only. No yarn.
- Major upgrades and runtime jumps are not attempted.
- The test guard catches deleted, skipped, commented-out and changed test lines. It does not catch a line added to a test that weakens it, so review test changes.
- With the `command` test runner the whole suite is one result, so any failure counts as new.
- A CI job that already fails on the base branch is not counted on a PR, and the PR comment and report name it. `npm run baseline` records those jobs from the CI run on the base commit; with no such run, every failing check counts. A job that fails on the base and also gets a new failure from the PR is still not counted.
- Real items took about 1 to 7 minutes and $0.17 to $1.07 each. A small queue will not fill six hours.

## AI tools used

- **Tirion** was the build tool, running Claude models. See [docs/PROMPTS.md](docs/PROMPTS.md).
- **At run time** the crew uses `gemini-4-neon` (Tirion fixes) and `gemini-4-hydrogen` (Triage and Reporter).

More: [build plan](docs/IMPLEMENTATION_PLAN.md), [friction log](notes/friction.md).
