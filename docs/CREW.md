# The crew: roles, boundaries, and what happens when a person is needed

The night runs with nobody watching and nobody answering. This page says what each role may do, what stops it from doing more, how Omega keeps the work going, how the work is checked without a person, and where a person comes in. Every boundary named here is enforced in code, not only asked for in a prompt.

## Roles and their boundaries

| Role | Kind | May do | Cannot do, and what stops it |
| --- | --- | --- | --- |
| **Scout** | tool steps | Read `npm audit`, `npm outdated`, `npm ls`, `npm view` | Run the target's install scripts (`--ignore-scripts`), see a secret (`cleanEnv` in `src/tools/exec.ts`), hang (a time limit on every command, limited retries) |
| **Triage** | Omega agent (`gemini-4-hydrogen`) | Ask Tirion to *read* the code, then give a verdict: reachable or not | Edit anything: its Tirion runs in `--mode ask`. Spend past the item's cap: `spendOnAgent` in `src/budget.ts` gives it a hard spend budget. Approve its own hand-off: the route to the maintainer needs approval (recipe 45), which nobody gives at night, so the item is parked |
| **Upgrader** | tool steps | Change `package.json`, add an `overrides` entry, install, commit, in one worktree per item on branch `nightshift/<id>` | Touch another branch: `prepare` refuses any branch not under `nightshift/`. Clean up outside its worktrees: `discard` refuses. Run git hooks: `core.hooksPath=/dev/null` |
| **Tester** | tool steps | Run the target's tests and compare them with `nightshift.baseline.json` | See a secret: tests run with the cleaned environment. Count a lucky run: a new failure is run once more before it counts |
| **Fixer** | Tirion, headless | Change files in the item's worktree, at most 3 times per item (1 for SonarQube issues) | Ask anyone: `--prompt-permission-mode fail-on-ask`. Leave the worktree: `--access workspace` and `--shell-sandbox required`. Use the GitHub token: the sandbox does not inherit the environment, and only the Gemini key and the read-only SonarQube pair are passed. Weaken tests, change CI or test config, or change the dependencies: every attempt's diff goes through `src/tools/integrity.ts` and `src/tools/fixer.ts`, and a rejected attempt is thrown away, with the reason given to the next attempt |
| **Gatekeeper** | tool steps | Push the item's branch, open a **draft** PR, wait for CI and the SonarQube gate, mark the PR ready, label and comment | Push the base branch: `push` refuses anything not under `nightshift/`. Merge: the code has no merge command at all. Mark ready on a partial answer: ready needs CI success, gate OK, no changed test lines, and no large code change |
| **Reporter** | Omega agent plus a fixed template | Write the morning report and a short note in its own voice | Claim success without evidence: a "passed" line with no link is reworded (`unbackedClaims`). Invent numbers or verdicts in its note: `acceptNote` drops a note with links, "passed", "green", "safe", "merged", or any number not in the facts |

## How Omega manages the crew

Only APIs from Omega's cookbook recipes 09, 39, 41, 45 and 52 are used (AGENTS.md).

- **The night** (`src/workflows/night.ts`) is a recipe-39 workflow: `scout`, `drain`, `report`. Every `workflow.checkpointed` event is saved atomically to `runs/state/night-<date>.json`, and a restart resumes from it.
- **Each item** (`src/workflows/item.ts`) is a workflow of seven tool steps: `upgrade`, `test`, `fix`, `draft-pr`, `gate`, `sonar-fix`, `publish`. Finished steps are saved in `runs/state/items/<id>.json` after every step, so a restart skips them. Each step checks first: whether the branch, the commit or the pull request already exists.
- **Each Tirion run** is a supervised session (recipe 52): `createShellSubagentProfile`, a `LocalSandbox` that does not inherit the environment, and a `SubagentSupervisor` with a `FileSubagentSessionStore`. After a crash, sessions still open in the store were cut off: their items are charged an assumed cost and run again.
- **Spend** goes through recipe 09's spend ledger, plus our own ledger for Tirion's reported cost, saved after every entry: $1 per item, $20 per night.
- **Hand-offs** use recipe 45: the Triage agent can hand an item to the maintainer only through a route that requires approval.

## Keeping going with nobody there

| Risk | What the crew does |
| --- | --- |
| The process is killed | Restart resumes the night from its checkpoint; finished items are skipped (`skip` lines); the cut-off step runs again and checks before it acts |
| An item crashes the crew every time | An item cut off twice is parked for a person |
| One item throws | It is parked with the reason; the night goes on |
| Tirion outlives a killed crew | On start, the crew stops every process the dead one left (`src/tools/processes.ts`) |
| Two crews at once | A lock file holding the process ID; a stale lock is taken over |
| A command or service hangs | Every command has a time limit; network calls retry with backoff; the gate wait ends after 20 minutes |
| The crash repeats on restart | `scripts/night.sh` restarts at most 5 times per target, and never after a person stops it |
| Money runs out | The item is parked over $1; no new item starts over $10, and the log says `BUDGET-STOP` |
| The machine is not ready | `npm run preflight` checks 14 things before the night, including keys, Tirion, npm 10 or newer, the baseline, and that Tirion's home folder is private |
| The machine sleeps | `caffeinate` on macOS, `systemd-inhibit` on Linux |

## Checking the work without a person

A change becomes a ready pull request only when four independent checks agree:

1. **The tests against the baseline.** Every test that passed before must pass; no test may disappear or be skipped (`src/tools/tests.ts`).
2. **The test guard.** No deleted test, no `.skip` or `.only`, no change to CI or test config, no change to the dependencies by the Fixer (`src/tools/integrity.ts`, `src/tools/fixer.ts`).
3. **CI on the pull request**, run by GitHub, not by the crew.
4. **The SonarQube Cloud quality gate** on the pull request. When it fails, Tirion gets the issues once, and the gate is checked again.

Nothing is merged. A ready pull request is still waiting for a person to merge it.

## When a person is needed

The crew never asks and never waits. When a decision belongs to a person, the item stops in a safe state and says why:

| Trigger | Where it ends up |
| --- | --- |
| A fix changes what an existing test expects | Draft PR, label `night-shift:needs-human`, a comment showing the changed test lines |
| A fix adds a source file or more than 40 lines of library code | Draft PR, same label, "review the new code" |
| CI fails, the gate fails, or neither answers in 20 minutes | Draft PR, same label, the reason in a comment |
| The fix needs a new major version or a newer Node | Parked before any change; a shipped advisory goes down the Triage hand-off route and into **Needs you** |
| Tirion would have asked a question | `fail-on-ask` ends that attempt; after 3 attempts the item is parked and the worktree restored |
| An item was cut off twice, or its money ran out | Parked, with the reason |

All of these land in the morning report's **Needs you** and **Tried and failed** sections, each with a suggested next step, and in the Discord or Slack post when `DISCORD_WEBHOOK_URL` is set.

## What is not guaranteed

- The test guard cannot see a new line that weakens an assertion. That is why every pull request that touches an existing test stays a draft.
- Tirion's cost is its own estimate. A run cut off by a crash reports none, so its item is charged up to $0.45.
- With the `command` test runner the whole suite is one result, so any failure counts as new.
