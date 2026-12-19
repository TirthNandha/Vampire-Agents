# Upgrade and Security Night Shift: build guide

Dec 18, 2026 · @Himanshu Chavda

> Where this file and [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) disagree, the latter wins. In particular, the crew does not use `DurableRunController`, `FileDurableRunStore`, `DurableRunWorker` or `sweepStaleSessions`: they are not in the cookbook recipes.

## Summary

We are building an Omega crew that works through a repo’s vulnerable and outdated dependencies overnight. It ranks each vulnerability by whether the vulnerable code actually ships and runs, upgrades on a branch, has Tirion fix whatever breaks, and marks a PR ready only when tests and the SonarQube Cloud quality gate pass. Everything else is reverted and explained in the morning report. The target is a fork of Express 4.17.1, already checked on 18 December: 31 vulnerable packages by `npm audit` and about 1,150 tests that run in seconds.

**Decision 1: Tirion is the main coding tool, not Claude Code.** The rules say Tirion must be the main tool, any other AI tool must be listed in the README, and the demo must show Tirion building. Tirion can use a Claude plan or API key as its model, so you can keep working with Claude inside Tirion. We build in Tirion directly: Plan mode first, then Build, committing as we go. The exact prompts are in the Tirion prompts tab. Any other AI tool used for help goes in the README.

**Decision 2: two repos.** `Vampires-Agents` ([github.com/TirthNandha/Vampires-Agents](https://github.com/TirthNandha/Vampires-Agents), moved from `himanshu-systems` on 18 Dec) is the crew: TypeScript on Omega, the submission repo, connected to SonarQube Cloud with a green gate on real code. `express-nightshift` is the target: a fork of an old Express release that the crew works on.

**Decision 3: core first, extras later.** The core is scan, reachability triage, upgrade, test, Tirion fix, draft PR, SonarQube gate and report. Runtime end-of-life, secrets and container images come only after a clean overnight run.

## Hackathon requirements checklist

Missing any of the first eleven rows stops the project from being judged or costs heavy points. The list comes from the [hackathon page](https://www.wemakedevs.org/hackathons/nightshift), checked on 18 December; submissions close Wed 23 Dec at 11:59 PM IST.

| Requirement | How we meet it | Due | Status |
| --- | --- | --- | --- |
| Every team member registered | Each member registers with a WeMakeDevs account | Fri 18 Dec | To do |
| Public repo started during the hackathon | `TirthNandha/Vampires-Agents`, public, created on 18 Dec | Fri 18 Dec | Done |
| Tirion is the main build tool | Plan in Tirion first, build in Tirion, commit as you go; list Claude Code and any other AI tool in the README | All week | Done: listed in the README |
| Agents run on Omega | Install only `@future-agi/omega-core`, `@future-agi/omega-sdk` and `@future-agi/omega-memory`; never anything from the `@omega` scope | Fri 18 Dec | Done |
| Repo on SonarQube Cloud, gate passing on main, on real code | CI-based analysis with test coverage on every push to `Vampires-Agents` | Sat 19 Dec | Done: gate passing on 18 Dec; keep it green |
| Clear agent roles | Named agents with one job each (see Step 3) | Sat 19 Dec | Done |
| Readable, timestamped run log in `runs/` | One line per step: time, step, result | Sat 19 Dec | Done |
| Agents rely on Tirion and SonarQube to check work | Tirion fixes with SonarQube checks connected; the verifier waits for the gate on each PR | Sun 20 Dec | Done |
| Pull-the-plug test: restart resumes, no repeated work | Checkpoint after every step, idempotent steps, one resume command | Sun 20 Dec | Done: 10 of 10 on the keyless demo |
| 6+ hours unattended, nobody answers the agents | Overnight run, logs committed to `runs/` | Mon 21 Dec night | To do |
| Demo video, 3 minutes or less | Shows Tirion building, the agents working and the pull-the-plug test | Tue 22 Dec | To do: script in docs/DEMO_SCRIPT.md |
| README | What the agents do, how to run them, setup steps, `.env.example`, AI tools used, how to run the pull-the-plug test | Mon 21 Dec | Done |
| Submit the SonarQube Cloud project link | From the `Vampires-Agents` project page | Wed 23 Dec | To do |
| Submit the 6-hour run log | Link to the file in `runs/` | Wed 23 Dec | To do |
| Feedback form on Tirion and Omega | Keep a friction log all week, then fill it in | Wed 23 Dec | In progress: draft in docs/SUBMISSION.md |
| Project page on WeMakeDevs | Submit by 6 PM, not midnight | Wed 23 Dec | To do |
| Own time and computer, no employer code or secrets | Personal machine and accounts only | All week | To do |
| Bonus: best morning report | Honest, useful, fun report (Step 5) | Sun 20 Dec | Done |
| Bonus: social posts on X and LinkedIn | Say it is for the Night Shift hackathon; tag Sonar, Future AGI and WeMakeDevs; live before close | Tue 22 Dec | To do: drafts in docs/SUBMISSION.md |
| Draw: star Omega on GitHub | Star `future-agi/omega` | Fri 18 Dec | Done |

Judges run the pull-the-plug test themselves on finalists, so the README must let a stranger reproduce it in a few commands.

## Architecture

*Diagram: Only changes that pass tests and the SonarQube gate become ready PRs (nightly flow · 3 setup steps, a per-item loop, 1 gate)*

Every item ends in one of two places: a ready PR that passed the tests and the SonarQube gate, or a parked item with notes for a human. Both land in the morning report.

## Step 1: accounts, installs and the two repos (Friday evening)

By the end of tonight both repos exist, both tools run, and SonarQube Cloud analyses both repos.

### Tools

1. Check Node: `node --version` must be 22.18 or newer (`nvm install 22` if not). Install the GitHub CLI and run `gh auth login`.
2. Install Tirion with the one-line installer from [tirioncode.com/docs](https://www.tirioncode.com/docs/), open a new terminal, and run `tirion`. Setup asks for appearance, provider, model, access and SonarQube; pick your Claude plan or an API key as the provider. `/setup` reruns it later.
3. Install the Omega CLI: `npm i -g @future-agi/omega`, then `omega --version`. Check it offline with `omega chat --backend echo "hello"`.
4. Start a friction log (`notes/friction.md`) now. Every annoyance with Tirion or Omega goes in it; it becomes your feedback form on Wednesday.

### The crew repo: `Vampires-Agents`

1. `gh repo clone TirthNandha/Vampires-Agents && cd Vampires-Agents`
2. Open Tirion in the folder and use **Plan** mode first. Paste the hackathon’s starter prompt from the hackathon page, then add: *“The project is a TypeScript Omega crew that upgrades vulnerable dependencies in another repo overnight. Use only @future-agi/omega-core, @future-agi/omega-sdk and @future-agi/omega-memory. Set up TypeScript, vitest with lcov coverage, a .env.example, an AGENTS.md with these rules, and a runs/ folder.”*
3. Switch to **Build** mode, let Tirion scaffold it, run the tests, and commit. Commit after every working change from now on; the commit history is evidence that Tirion built it.
4. Create `AGENTS.md` (Tirion’s project instructions file) with the rules from the summary: Omega packages only from `@future-agi`, every step idempotent, never push to `main` of the target, log every step to `runs/`.

### The target repo: `express-nightshift`

1. Fork `expressjs/express` on GitHub, rename the fork to `express-nightshift`, and clone it.
2. Make the old release the default branch: `git fetch --tags && git push origin refs/tags/4.17.1:refs/heads/baseline`, then set `baseline` as the default branch in the repo settings.
3. Record the baseline: `npm install`, then run the suite without `--bail` (`npx mocha --require test/support/env --reporter dot --check-leaks test/ test/acceptance/`). On Node 22 we saw 1,146 passing and 4 failing, all in `express.json()`, because newer Node versions word JSON parse errors differently. Save the result as `nightshift.baseline.json` in the crew repo; the crew judges every change against it.
4. Note that `npm test` uses `--bail` and the old `istanbul` for coverage. The crew should call mocha directly, and modernising coverage to c8 is a good first job for it.

### SonarQube Cloud

1. Sign up free with GitHub ([SonarQube Cloud](https://www.sonarsource.com/products/sonarqube/cloud/signup-free/)) and import both repos.
2. Use CI-based analysis, not automatic analysis, so coverage counts toward the gate. Follow the [GitHub guide](https://docs.sonarsource.com/sonarqube-cloud/getting-started/github/): add `SONAR_TOKEN` as a repo secret and a workflow that runs tests with lcov coverage, then the SonarQube scan.
3. In `sonar-project.properties`, point `sonar.javascript.lcov.reportPaths` at `coverage/lcov.info`.
4. Open Tirion inside `express-nightshift` and connect SonarQube when setup offers it, so Tirion’s own checks review every fix it makes.
5. Push to `Vampires-Agents` main and confirm the gate is green before going further.

### Secrets

Put keys in `.env` (git-ignored) and list their names in `.env.example`: the model key, a fine-grained GitHub token limited to `express-nightshift` with contents and pull-request write access, and a SonarQube Cloud token with read access.

## Step 2: prove Omega can drive Tirion headless (Friday night)

This is the riskiest link in the whole project, so test it before building anything else. Done means an Omega script starts Tirion on the target repo, Tirion makes a change without asking anything, exits 0, and the script reads its JSON result.

### By hand first

1. Read-only run inside `express-nightshift`:

```bash
tirion --prompt "Run the express.json tests and explain why 4 fail. Change nothing." \
  --mode ask --format result-json --timeout 600 > out.json
jq -r '.final_text' out.json
```

2. A real fix, run the way the crew will run it:

```bash
tirion -p @tasks/fix-json-tests.md --format result-json \
  --prompt-permission-mode fail-on-ask --allow-network --timeout 1200 \
  --cd ../express-nightshift > fix.json; echo "exit $?"
```

3. Read the exit code. `0` means done; `1` means it stopped short, including when `fail-on-ask` refused an approval; `75` means the provider connection dropped and a rerun is safe; `143` means the timeout ran out ([Tirion docs](https://tirioncode.com/docs/automation/)).
4. If you get `1` from refused approvals, raise the run’s access level with `--access` until edits and test commands go through without asking. `--allow-network` is needed for `npm install`.

### Then inside Omega

Use the pattern from cookbook recipe 52 ([Omega](https://github.com/future-agi/omega/tree/main/examples/cookbook/52-supervise-cli-subagents)):

- `createShellSubagentProfile({ id: 'tirion-fixer', command: 'tirion', args: [...], env: {...}, timeoutMs })` describes the Tirion call. The task text goes to Tirion’s stdin, and Tirion adds piped text to the prompt.
- `new LocalSandbox({ mode: 'local', root: worktreePath, inheritEnv: false })` keeps your other secrets away from Tirion, so pass the model key through the profile’s `env` or point `TIRION_SETTINGS_PATH` at a settings file.
- `SubagentSupervisor` with a `FileSubagentSessionStore` records each Tirion run. Give it a fixed `supervisorId` so a restarted crew can call `sweepStaleSessions()` to clean up a run that died mid-crash.
- The result’s status is `succeeded`, `failed`, `timed_out` or `cancelled`. Parse `final_text`, `outcome`, `session_id` and `usage` from stdout; if the output preview is cut short, have Tirion write its answer to a file with `-o` and read that instead.

**Watch the import names.** The recipes import from `@omega/core` because they live inside Omega’s own repo. In your project, import the same classes from `@future-agi/omega-core`, and never install anything from the `@omega` scope.

**Tirion prompt for this step:** *“Using Omega cookbook recipe 52 as reference, write src/tools/tirion.ts: a function runTirion(task, worktree) that runs Tirion headless through CommandSubagentRunner with fail-on-ask, result-json and a 20-minute timeout, and returns status, exit code, final\_text and usage. Add a vitest test with a fake CLI.”*

## Step 3: build the crew (Saturday)

The crew is seven roles, each with one job, which is what the Omega judges look for. Build the plain tools first with tests, then the per-item workflow, then the nightly workflow, then the two model-backed agents.

### Roles

| Role | Kind | Job |
| --- | --- | --- |
| Scout | Tool steps | Runs `npm audit --json`, `npm audit --omit=dev --json`, `npm outdated --json` and `npm ls --all --json`; reads Node versions from `.travis.yml`, `appveyor.yml` and `engines`, and end-of-life dates from the endoflife.date API |
| Triage | Omega agent | Gives each advisory a reachability verdict and builds the ranked work queue |
| Upgrader | Tool steps | Creates a git worktree on branch `nightshift/<package>-<version>` and installs the fixed version |
| Tester | Tool steps | Runs mocha without `--bail` and compares results with `nightshift.baseline.json` |
| Fixer | Tirion, headless | Fixes new test failures, at most three attempts, with SonarQube checks connected |
| Gatekeeper | Tool steps | Opens a draft PR, waits for CI and the SonarQube Cloud gate, and checks no tests were deleted or skipped |
| Reporter | Omega agent | Writes the morning report from the run state and log |

### Reachability triage

The verdict answers one question: does the vulnerable code ship and run? It has three levels, and the third is a stretch goal.

1. **Ships?** A package that appears in `npm audit` but not in `npm audit --omit=dev` is dev-only and never ships. On the Express baseline, 25 of the 31 vulnerable packages are dev-only, including all 7 critical ones.
2. **Used?** For shipped packages, `npm ls <package>` gives the chain (for example express to body-parser to qs). Tirion in `--mode ask` then checks whether the advisory’s affected function is called from the code and with which options.
3. **Runs? (stretch)** Run the tests under `c8 --exclude-node-modules=false` and check whether the vulnerable package’s code actually executed.

The queue is grouped by package, one upgrade per package, in this order: reachable critical and high, other reachable, dev-only, then outdated packages with no advisory. Any major-version bump or runtime change is marked risky and parked for morning approval instead of attempted.

### One queue item, step by step

1. **Upgrade:** a worktree from `baseline`; `npm install <package>@<fixed>`, or an `overrides` entry for a transitive package; commit.
2. **Test:** run the suite; a test that passes in the baseline and fails now is a break.
3. **Fix:** if anything broke, Tirion gets the advisory, the diff and the failing output, with the rule *“make the tests pass without weakening or deleting tests, and touch no unrelated files”*. Retest after each attempt, three attempts at most.
4. **Draft PR:** push and run `gh pr create --draft`, with the advisory, the reachability verdict and the test results in the body.
5. **Gate:** poll `https://sonarcloud.io/api/qualitygates/project_status?projectKey=<key>&pullRequest=<n>` until it reads `OK` or `ERROR`, with a 20-minute limit. Also diff the test files and fail on any deleted test or new `.skip`.
6. **Publish:** on pass, `gh pr ready <n>` and add the label `night-shift:ready`. On failure, leave the PR as a draft labelled `night-shift:needs-human` and record why.

Every step must be safe to run twice: check whether the branch, commit or PR already exists before creating it. Omega reruns the step that was in flight when the process died, so this is what stops duplicate PRs after the pull-the-plug test.

### Repo layout

```text
Vampires-Agents/
  src/tools/        audit.ts git.ts tests.ts tirion.ts github.ts sonar.ts log.ts
  src/workflows/    night.ts item.ts
  src/agents/       triage.ts reporter.ts
  src/main.ts       start | resume | report
  tasks/            prompt templates for Tirion
  runs/             logs, reports, state/
  nightshift.config.json   target path, budgets, limits
  AGENTS.md  README.md  .env.example  sonar-project.properties
```

### Budgets

Give each agent a spending cap (`spendBudget: { maxRunUsd }`, cookbook recipe 09) and add each Tirion run’s `usage` to a nightly ledger. When the ledger hits the nightly cap, the crew starts no new items and says so in the report. A cheaper model is fine for triage and the report.

**Tirion prompt to start this step:** *“Read AGENTS.md and nightshift.config.json. In Plan mode, design src/workflows/item.ts as an Omega workflow (defineWorkflow, toolStep) with the six steps upgrade, test, fix, draft-pr, gate and publish. Each tool must be idempotent. Then build the tools one at a time with vitest tests.”*

## Step 4: checkpoints, run log and the pull-the-plug test (Saturday to Sunday)

A restarted crew must carry on from the last saved step, never redo finished work, and never open a second PR. This is worth points twice: in Omega’s 25 and in the demo.

### Saving progress

1. **Nightly workflow:** scout, triage and report are workflow steps. Save every `workflow.checkpointed` event to `runs/state/night-<date>.json` the way cookbook recipe 39 does: write a temp file, then rename it, so a kill mid-write leaves the previous checkpoint intact.
2. **Queue items:** submit each item as a durable run (`DurableRunController` with a `FileDurableRunStore` in `runs/state/durable/`) and drain them with `DurableRunWorker`. The store checkpoints each step.
3. **Tirion runs:** the `SubagentSupervisor` session store records them; on start, `sweepStaleSessions()` marks any run orphaned by a crash as failed so it is retried cleanly.
4. **One entry point:** `npm run nightshift` starts a new night or, if an unfinished one exists, resumes it. There is no separate command to remember.

The step that was running when the process died runs again on resume. That is why every tool checks first (does the branch exist, is the commit there, is a PR open for this branch) before acting.

### The run log

Write one human-readable line per step to `runs/<date>/night-shift.log`, plus the same events as JSONL for the report:

```text
2026-12-21T23:14:05+05:30  item 07/22  qs 6.7.0 -> 6.7.x  test     PASS 1146/1150 (4 known baseline failures)
2026-12-21T23:31:40+05:30  item 07/22  qs 6.7.0 -> 6.7.x  gate     OK  PR #14 ready
2026-12-21T23:32:02+05:30  RESUME   crash detected; 6 items done, re-running step gate for item 08
```

Log every start, resume, retry, park and budget stop explicitly. Judges read this file to confirm six unattended hours, and the timestamps are the proof.

### The pull-the-plug drill

1. Start the crew and wait until an item is in the middle of a Tirion fix.
2. Kill it hard: close the terminal or run `kill -9` on the process.
3. Run `npm run nightshift` again.
4. Check three things: the log shows a RESUME line, finished items were skipped, and `gh pr list` shows no duplicate PRs.

Script it as `scripts/pull-the-plug.sh` (start, wait a random time, `kill -9`, restart, assert the three checks) and run it ten times before Sunday night. Judges will run this test on finalists, so put the script and its expected output in the README.

## Step 5: the morning report (Sunday)

The report is what a real team would read over coffee, and it is judged separately for clarity, usefulness, honesty about failures and fun. The Reporter agent writes it from the run state and the JSONL log into `runs/<date>/morning-report.md`, and optionally posts it to a Discord or Slack webhook.

**Structure**

1. **Headline:** one line, such as “9 PRs ready, 3 need your decision, 1 upgrade broke and was rolled back.”
2. **Ready to merge:** each PR with package, advisory, reachability verdict, test result and gate status, all linked.
3. **Needs you:** risky items parked for approval, each with the decision needed and what the crew recommends.
4. **Tried and failed:** what broke, what Tirion tried, and why the crew stopped. This section is where honesty earns points.
5. **Not urgent:** dev-only vulnerabilities, with a one-line reason each never ships.
6. **Night stats:** start and end time, items done, Tirion runs, spend against budget, restarts survived.

**Rule:** the report never says something passed without a link to the evidence: the PR, the CI run or the gate page.

```markdown
## Shift handover: Mon 21 Dec, 22:30 to 05:10
9 PRs ready, 3 need you, 1 rolled back. Nothing was merged without you.

Ready: qs 6.7.0 -> patched 6.x (prototype pollution, reachable via req.query), PR #14, tests 1146/1150 (same 4 as baseline), gate OK
Needs you: Node 22 in CI breaks 4 JSON error tests; Tirion has a fix ready in draft PR #19
Rolled back: one upgrade broke router tests after 3 Tirion attempts; parked with its notes
```

## Step 6: the 6-hour unattended run (Saturday, Sunday and Monday nights)

Any clean run of six hours or more during the hackathon qualifies, so treat Saturday and Sunday as real attempts and keep every log. Monday night is the planned official run, with Tuesday night as the fallback.

### Make sure there is six hours of real work

The Express baseline gives 6 shipped and 25 dev-only vulnerable packages, plus outdated packages with no advisory. At roughly 10-15 minutes per item, including CI and the gate wait, that fills the night. If a trial run finishes early, add a second old fork to the queue rather than padding: judges read the log, and sleeps look like padding.

### Keep the machine alive

- Plug in and stop sleep: `caffeinate -dimsu` on macOS or `systemd-inhibit` on Linux, or run on a small cloud VM.
- Run under a process manager that restarts on crash, such as `pm2 start npm --name nightshift -- run nightshift`. An automatic restart resumes from the checkpoint and is not a human touching the agents.
- Never answer an agent. The crew never waits on a human, and Tirion runs with `fail-on-ask`.

### Pre-flight checklist

- [ ] `gh auth status` and the SonarQube token both work
- [ ] The nightly budget cap is set
- [ ] The target is reset: earlier trial PRs closed and branches deleted, so the night starts clean
- [ ] `nightshift.baseline.json` matches the current baseline
- [ ] Enough disk for worktrees and `node_modules`
- [ ] Start at about 10:30 PM and do not touch anything until 7 AM

Afterwards, commit `runs/` to the repo. That folder is your evidence of unattended work.

## Step 7: README, demo video and submission (Monday to Wednesday)

### README sections

1. One-paragraph pitch and a screenshot of a real morning report.
2. How it works: the architecture diagram and the seven roles.
3. How Tirion and SonarQube check the work: Tirion’s SonarQube checks on every fix, and the gate on every PR.
4. Quick start: prerequisites, `cp .env.example .env`, `npm install`, `npm run nightshift`.
5. Pull-the-plug test: `scripts/pull-the-plug.sh` and its expected output.
6. The six-hour run: a link to the log in `runs/`, with start and end times.
7. Safety rules: never pushes to the target’s main branch, never merges, PRs only.
8. AI tools used: Tirion as the main tool, with the models it used; Claude Code and anything else, with what each was used for.
9. Known limits and what failed: honesty here matches the morning report.
10. Links: both SonarQube Cloud projects and the PRs the crew opened.

### Demo video, 3 minutes or less (record Tuesday)

| Time | Show |
| --- | --- |
| 0:00-0:15 | The problem: bots open PRs, humans fix the breakage and sort real risks from noise |
| 0:15-0:45 | Tirion building the crew: a Plan-then-Build session and the commit history |
| 0:45-1:30 | The agents working: the log scrolling, a dev-only vulnerability marked not urgent, a PR turning ready with the gate green |
| 1:30-2:15 | Pull-the-plug, live in one take: `kill -9` during a Tirion fix, restart, the RESUME line, no duplicate PR |
| 2:15-2:45 | The morning report |
| 2:45-3:00 | The evidence: six-plus hours of log timestamps, ready PRs, the green gate |

Aim for 2:50 so trimming never pushes it over three minutes.

### Social posts (Tuesday, for the keyboard bonus)

Post on both X and LinkedIn with a morning-report screenshot and a short clip. Say it is for the Night Shift hackathon and tag Sonar, Future AGI and WeMakeDevs in both. Both must be live before submissions close.

### Submission (Wednesday, finish by 6 PM IST)

- [ ] Public `Vampires-Agents` repo URL
- [ ] SonarQube Cloud project link, with the gate green on main at that moment
- [ ] Link to the six-hour run log in `runs/`
- [ ] Demo video link
- [ ] Feedback form on Tirion and Omega, filled from the friction log
- [ ] Project page on WeMakeDevs
- [ ] X and LinkedIn post links

Do not push to `Vampires-Agents` main after submitting; a red gate during judging would cost points.

## Day-by-day schedule

The schedule leaves three overnight chances for the six-hour run and a full buffer day. Feature freeze is Monday at 6 PM.

**Friday 18 Dec, evening**

- [ ] Register every teammate and star Omega
- [ ] Step 1: tools, both repos, SonarQube Cloud on both, crew gate green
- [ ] Step 2: Tirion headless by hand, then from an Omega script

**Saturday 19 Dec**

- [ ] Scout, upgrader and tester tools with tests
- [ ] Per-item workflow with checkpoints and the run log
- [ ] Night: trial run 1, even if only part of the flow works

**Sunday 20 Dec**

- [ ] Read trial 1’s log and fix what broke
- [ ] Tirion fix loop with SonarQube checks, draft PRs and the gate check
- [ ] Triage agent and the morning report
- [ ] Pull-the-plug script, run ten times
- [ ] Night: trial run 2, full flow, aiming for six hours

**Monday 21 Dec**

- [ ] Fix whatever trial 2 exposed
- [ ] README complete; crew gate green
- [ ] Stretch goals only if everything above is green
- [ ] 6 PM: feature freeze
- [ ] Night: official six-hour run

**Tuesday 22 Dec**

- [ ] If Monday’s run failed, fix it and rerun tonight, the last safe night
- [ ] Record the demo video
- [ ] Post on X and LinkedIn

**Wednesday 23 Dec**

- [ ] Feedback form and project page
- [ ] Submit everything by 6 PM IST

## Risks and how to beat them

### The big one: a target repo with real outdated dependencies and decent tests

This risk is already solved, and the check is something you can repeat in five minutes. **Use a time-travel fork:** an old release tag of a well-known, well-tested library. It has years of real advisories with real fixes, and its own test suite proves whether an upgrade broke anything.

**Verified on 18 December:** Express 4.17.1 installs on Node 22, `npm audit` reports 31 vulnerable packages (6 of them in shipped code: body-parser, path-to-regexp and qs high; cookie, send and serve-static low), and about 1,150 tests run in seconds. Only 4 fail, all for the same reason: Node 22 words JSON parse errors differently. That gives the crew a real first fix on night one.

**How to use it**

1. Fork Express, create branch `baseline` from tag 4.17.1, and make it the default branch. Never touch the real Express project: all PRs go to your fork.
2. Record the baseline in `nightshift.baseline.json`: the 4 known failing tests, the audit counts and the Node version. The tester compares against it, so pre-existing failures never block an upgrade and never count as success.
3. Add a GitHub Actions workflow to the fork that runs the tests on Node 22 and sends coverage to SonarQube Cloud, so every PR gets a real gate.

**Backup targets**, if you want variety or more hours of work: pick another old tag that passes this test.

| Check | Why |
| --- | --- |
| Tests finish in under 5 minutes | The crew runs them many times a night |
| No database, network or paid service needed | It must run unattended |
| At least 10 vulnerable packages, some shipped | Triage needs both kinds |
| Permissive license (MIT, BSD, Apache) | Your fork is public |
| Under 90% of tests fail on Node 22 | Otherwise it is a rewrite, not an upgrade |

Koa, Hapi and older Next.js examples are worth checking the same way. Check before trusting them; this guide only verified Express.

### Other risks

| Risk | What to do |
| --- | --- |
| Not enough work for six hours | Queue all 31 advisories plus outdated packages; add a second fork if a trial ends early |
| Tirion stops to ask a question at night | Run it with `fail-on-ask`; treat a stop as “park this item”, never as a wait |
| A fix that deletes or skips tests | The Gatekeeper fails any diff that removes tests or adds `.skip`, and test counts must match the baseline |
| Major-version upgrades break everything | Upgrade within the major first; major or runtime jumps become “needs you” items with Tirion’s notes |
| Cost runs away | Nightly and per-item budget caps; the crew stops cleanly and the report says why |
| Laptop sleeps or crashes | Disable sleep, use pm2 or a cloud VM; checkpoints make a restart safe |
| Crew repo’s own gate fails | Write tests as you go; check the gate every evening, not on Wednesday |
| Duplicate PRs after a restart | Branch names come from item ids; check for an open PR before creating one |
| SonarQube gate is slow | Poll with a timeout; work on the next item meanwhile; if it never reports, park the item |
| Breaking the “Tirion is the main tool” rule | Plan and build in Tirion with Claude as its model; use Claude Code only for help, and list it in the README |
| API keys leak into the public repo | Keep keys in `.env`, commit only `.env.example`, and run gitleaks in CI |

## Sources

- [Night Shift hackathon page](https://www.wemakedevs.org/hackathons/nightshift): rules, judging, submission list and starter prompt (rechecked 18 December)
- [Tirion on GitHub](https://github.com/tirioncode/tirion): install script, headless flags, exit codes and docs links
- [Omega on GitHub](https://github.com/future-agi/omega): cookbook recipes 09 (spend budget), 39 (crash-safe workflow), 41 (scheduled runs), 45 (approvals) and 52 (shell subagents)
- [SonarQube Cloud](https://sonarcloud.io): free for public repos; analysis from GitHub Actions
- [endoflife.date](https://endoflife.date): runtime end-of-life dates for the EOL-runtime checks
- [Express on GitHub](https://github.com/expressjs/express): tag 4.17.1, the target used for the checks in this guide
- [GitHub Advisory Database](https://github.com/advisories): the advisories behind `npm audit`
- Workspace checks on 18 December: Express 4.17.1 installed on Node 22, `npm audit` run with and without dev dependencies, and the full mocha suite run
