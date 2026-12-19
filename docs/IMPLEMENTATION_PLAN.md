# Implementation plan

Dec 18, 2026. This plan turns [PLAN.md](PLAN.md) into ordered tasks. Where the two disagree, this file wins: it replaces PLAN.md's use of `DurableRunController`, `FileDurableRunStore`, `DurableRunWorker` and `sweepStaleSessions` (see §1, IP-Q1).

## §1 Decisions

| # | Decision |
| --- | --- |
| 1 | Node 22 LTS everywhere: crew, target baseline and both CI pipelines (`.nvmrc` plus `engines`). |
| 2 | The target is `TirthNandha/express-nightshift`. The crew repo is `TirthNandha/Vampires-Agents` (moved from `himanshu-systems` on 18 Dec, full history kept). |
| 3 | The 4 `express.json` tests that fail on Node's error wording are one flagged "needs you" item. Tirion may change only the expected wording, never loosen an assertion; the PR stays a draft. |
| 4 | The target's CI, Sonar config and c8 coverage reach `baseline` through a setup PR that a person merges before night 1. |
| 5 | Major means the first non-zero version number changes (1.x→2.x, 0.4→0.7). Majors and runtime jumps are parked, not attempted. |
| 6 | Dry-run the queue before Saturday night; with fewer than about 25 attempted items, add a second old fork then. |
| 7 | Paid Gemini key: a stronger Gemini model for Tirion fixes, a cheaper one for the Triage and Reporter agents. Tirion fixes use `gemini-4-neon`, the agents `gemini-4-hydrogen` (picked 19 Dec). |
| 8 | Budget: $10 per night, $1 per item. Item cap hit: park the item. Night cap hit: start no new items, say so in the report. |
| 9 | pm2 restarts are allowed; each restart is logged as a RESUME line. Confirmed by Tirth on 19 Dec; the crash precautions in §6 come first. |
| 10 | `notes/` is committed; the friction log is `notes/friction.md`. |
| IP-Q1 | Omega APIs come only from cookbook recipes 09, 39, 41, 45 and 52. Queue state is our own atomic file plus recipe 39 checkpoints. |
| IP-Q2 | Omega agents call Gemini through `chatCompletionsModel` on Gemini's OpenAI-compatible endpoint, with our own price table. |
| IP-Q3 | When a target PR fails the gate, the crew fetches the PR's Sonar issues, has Tirion make one fix, re-checks, and otherwise parks. |
| IP-Q4 | Judges get both a keyless demo (`npm run demo:pull-the-plug`) and documented real setup. |
| P4-1 | An upgrade installs the newest release within the major version. |
| P4-2 | A shipped package whose vulnerable code is not reachable is still upgraded, ranked after reachable ones. |
| P4-3 | A runtime jump is an upgrade that cannot run on Node 22, or drops a Node version Express supports. It is parked. |
| P4-4 | The crew's Tirion gets read-only SonarQube tools. |
| P4-5 | A pull request that removes or rewrites lines in existing tests stays a draft labelled needs-human, with those lines in a comment. |
| P4-6 | A fix that adds a source file, or more than 40 lines of library code, also stays a draft for a person. |

## §2 Tasks by phase

Every task follows AGENTS.md: idempotent steps, atomic checkpoints, vitest tests for every new module, a commit per working change.

### P2 Repos and CI (PLAN Step 1, requirements checklist)

| Task | What it does | Files | Proven by | PLAN section |
| --- | --- | --- | --- | --- |
| T2.1 | Crew scaffold, with a config loader that rejects missing or invalid budgets and target | `package.json` (ESM, `engines >=22.18 <23`, scripts `nightshift`, `test`, `demo:pull-the-plug`), `.nvmrc`, `tsconfig.json` (strict), `vitest.config.ts` (lcov to `coverage/lcov.info`), `.gitignore`, `.env.example` (`GEMINI_API_KEY`, `GITHUB_TOKEN`, `SONAR_TOKEN`, `SONAR_ORG`, `TARGET_REPO_PATH`, `DISCORD_WEBHOOK_URL`), `nightshift.config.json`, `src/config.ts` | `test/config.test.ts` | Step 1 crew repo; Step 3 Budgets |
| T2.2 | Crew CI | `.github/workflows/ci.yml` (Node 22, `npm ci`, vitest with coverage, SonarQube Cloud scan, gitleaks), `sonar-project.properties` | Green gate on crew `main` with real code. Needs Tirth to import the project into SonarQube Cloud (CI-based analysis) and add `SONAR_TOKEN`. | Step 1 SonarQube Cloud |
| T2.3 | Atomic JSON writes (temp file, then rename) | `src/state/atomic.ts` | `test/state/atomic.test.ts`: a crash mid-write leaves the old file whole | Step 4 Saving progress |
| T2.4 | Run log: Step 4 line format plus JSONL, with token redaction | `src/tools/log.ts` | `test/tools/log.test.ts`: format, RESUME, PARK and BUDGET lines, redaction | Step 4 The run log |
| T2.5 | Target setup (setup PR) | `gh repo fork expressjs/express --fork-name express-nightshift`; tag 4.17.1 pushed to `baseline` and made the default; in a setup PR into `baseline`: `.github/workflows/ci.yml` (Node 22, mocha without `--bail`, c8 lcov, Sonar scan), `sonar-project.properties`, `.nvmrc` | A test PR on the fork shows CI and a gate result | Step 1 target repo; Risks "How to use it" |
| T2.6 | Baseline recorder | `src/tools/baseline.ts` (mocha JSON reporter), `src/record-baseline.ts` (`npm run baseline`), `nightshift.baseline.json` (failing test names and totals, audit counts and package severities with and without dev dependencies, Node version, revision, timestamp) | `test/tools/baseline.test.ts` with fixture mocha output | Step 1 target 3–4; Risks |
| T2.7 | Docs and notes | `AGENTS.md`: Gemini, budget. `docs/PLAN.md`: a note that this file supersedes the durable-run and `sweepStaleSessions` parts. | Review | Summary decisions |

### P3 Tirion headless spike (PLAN Step 2)

| Task | What it does | Files | Proven by | PLAN section |
| --- | --- | --- | --- | --- |
| T3.1 | Two by-hand runs with the flags verified in `tirion --help` (0.5.0): `--prompt`, `--format result-json`, `--prompt-permission-mode fail-on-ask`, `--allow-network`, `-C/--cd`, `-o/--output-last-message`, `--timeout`, `--mode ask`, `--access`. Record exit codes 0, 1, 75 and 143, the result-json fields, and the chosen Gemini model IDs and prices. Tirion uses its `google` provider with `GEMINI_API_KEY`. | `notes/spike-tirion.md` | The recorded output | Step 2 By hand first |
| T3.2 | `runTirion(task, worktree)` through `CommandSubagentRunner` | `src/tools/tirion.ts`, `test/fixtures/fake-tirion.mjs` | `test/tools/tirion.test.ts`: success, fail-on-ask exit 1, timeout, result parsing | Step 2 Then inside Omega |
| T3.3 | Tirion runs recorded as sessions in `runs/state/subagent-sessions.json` via `SubagentSupervisor` and `FileSubagentSessionStore`. On start, a session left non-terminal by a dead process marks its item for retry in our queue state (not `sweepStaleSessions`). | `src/tools/tirion.ts` | Supervisor test: start, wait, cancel; a fresh store reads the persisted sessions | Step 2; Step 4 Saving progress 3 |
| T3.4 | Gemini for Omega agents: `chatCompletionsModel` with Gemini's OpenAI-compatible `baseUrl`, our own price table, the cheaper model for Triage and Reporter | `src/models.ts` | Test against `startFakeOpenAIServer` | Step 3 Budgets |

### P4 Crew (PLAN Step 3)

| Task | What it does | Files | Proven by | PLAN section |
| --- | --- | --- | --- | --- |
| T4.1 | Scout: `npm audit` with and without dev dependencies, `npm outdated`, `npm ls`, Node versions | `src/tools/audit.ts` | Fixture-JSON tests | Roles (Scout) |
| T4.2 | Queue builder: one item per package; the major rule parks majors and runtime jumps; ordering; the flagged JSON-wording item | `src/queue.ts` | `test/queue.test.ts`: 1.x→2.x and 0.4→0.7 park, 0.4.1→0.4.2 is attempted | Reachability triage; Risks |
| T4.3 | Triage agent: reachability levels 1–2 (level 2 asks Tirion in `--mode ask`). Risky items take a handoff route with `requireApproval`; a blocked handoff means park, never wait. | `src/agents/triage.ts` | Scripted `liveOrScripted` test | Reachability triage; Roles |
| T4.4 | Upgrader: worktree, branch `nightshift/<pkg>-<ver>`, install or `overrides`, commit; each step checks before it acts | `src/tools/git.ts` | Temp git repo tests, including running twice | One queue item 1 |
| T4.5 | Tester: compare results with the baseline | `src/tools/tests.ts` | Fixture tests: new break, known failure, newly fixed | One queue item 2 |
| T4.6 | Fixer prompts, at most 3 attempts. Rule: no weakened or deleted tests, no unrelated files; the JSON item may change expected wording only. | `tasks/fix-tests.md`, `tasks/fix-sonar.md`, `src/tools/fixer.ts` | Fake-CLI attempt-loop tests | One queue item 3 |
| T4.7 | GitHub: look for an open PR before creating one, `--draft`, `ready`, labels | `src/tools/github.ts` | Fake `gh` runner tests, including idempotency | One queue item 4, 6 |
| T4.8 | Sonar: poll `api/qualitygates/project_status` with a 20-minute limit. On ERROR, fetch the PR's issues from `api/issues/search`, have Tirion make one fix, re-check; otherwise park. | `src/tools/sonar.ts` | Fake-fetch tests: OK, ERROR then fixed, timeout | One queue item 5–6; IP-Q3 |
| T4.9 | Test-integrity guard: deleted tests, `.skip` or `.only`, test count against the baseline | `src/tools/integrity.ts` | Diff fixture tests | One queue item 5; Risks |
| T4.10 | Item workflow: `defineWorkflow` with `toolStep`s `upgrade`, `test`, `fix`, `draft-pr`, `gate`, `sonar-fix`, `publish` | `src/workflows/item.ts` | Scripted workflow test | Step 3 prompt |
| T4.11 | Budgets: a shared spend ledger for model calls, plus a ledger file for Tirion `usage` | `src/budget.ts` | Ledger tests: item cap parks the item, night cap stops new items | Budgets |
| T4.12 | Queue dry run, `npm run nightshift -- plan`. Under 25 attempted items: add a second target that passes the backup-target checks. | `src/main.ts` | Output recorded in `notes/` | Step 6 Make sure there is six hours of real work; decision 6 |

### P5 Checkpoints and pull-the-plug (PLAN Step 4)

| Task | What it does | Files | Proven by | PLAN section |
| --- | --- | --- | --- | --- |
| T5.1 | Night workflow: scout, triage, items, report. Each `workflow.checkpointed` event is saved atomically to `runs/state/night-<date>.json` as in recipe 39; resume calls `runner.resume(workflow, { input }, { checkpoint })`. | `src/workflows/night.ts` | Kill-a-child-process test as in recipe 39 | Saving progress 1 |
| T5.2 | Queue state: atomic per-item status, so resume skips finished items and reruns the step in flight | `src/state/queue.ts` | Tests | Saving progress 2 |
| T5.3 | Entry point: `npm run nightshift` starts or resumes and logs a RESUME line; `report` is a subcommand | `src/main.ts` | Tests | Saving progress 4 |
| T5.4 | Pull-the-plug script, run 10 times: checks the RESUME line, skipped items and no duplicate PRs | `scripts/pull-the-plug.sh` | 10 recorded runs | The pull-the-plug drill |
| T5.5 | Keyless demo: a local fixture target, fake Tirion CLI, scripted model, fake `gh` and Sonar | `demo/`, `npm run demo:pull-the-plug` | A vitest e2e test, run in CI | IP-Q4; checklist note on judges |

### P6 Morning report (PLAN Step 5)

| Task | What it does | Files | Proven by | PLAN section |
| --- | --- | --- | --- | --- |
| T6.1 | Reporter agent (`runAgent`, cheaper model) writes the six sections into `runs/<date>/morning-report.md`; optional Discord post | `src/agents/reporter.ts`, `src/report/validate.ts` | Tests; the validator rejects any "passed" without an evidence link | Step 5 |

### P7 Overnight run (PLAN Step 6)

| Task | What it does | Files | Proven by | PLAN section |
| --- | --- | --- | --- | --- |
| T7.1 | pm2 and preflight: `caffeinate`; preflight checks gh, Sonar token, budget, baseline match, clean target and disk | `ecosystem.config.cjs`, `scripts/preflight.ts` | Preflight tests | Keep the machine alive; Pre-flight checklist |
| T7.2 | Trials Saturday and Sunday, official run Monday, fallback Tuesday; commit `runs/` | `runs/` | Six or more hours of timestamps | Step 6 |

### P8 README and submission (PLAN Step 7)

| Task | What it does | Files | Proven by | PLAN section |
| --- | --- | --- | --- | --- |
| T8.1 | README with all 10 sections, plus the keyless demo and the real setup | `README.md`, `docs/PROMPTS.md`, a Mermaid architecture diagram | A stranger runs the demo from the README | README sections |
| T8.2 | Human tasks: demo video (aim 2:50), social posts, feedback form from `notes/friction.md`, project page by 6 PM IST Wed 23 Dec, everyone registered, Omega starred; no pushes to `main` after submitting | — | — | Demo video; Social posts; Submission |

## §3 Omega APIs and where each comes from

All come from <https://github.com/future-agi/omega/tree/main/examples/cookbook>, are imported from `@future-agi/omega-core` (never `@omega/*`), and were confirmed present in `@future-agi/omega-core` 1.5.0 on 18 Dec 2026.

| Recipe file | APIs we use |
| --- | --- |
| `09-budget-capped-agent/index.mjs` | `runAgent`, `tool`, `chatCompletionsModel`, `createSpendBudgetLedger`, `createSpendBudgetedModelProvider`, `knownModelPrice`, `OmegaSpendBudgetExceededError`, `InMemoryTraceSink`, the `spendBudget: { maxRunUsd, priceTable }` option, `ledger.snapshot()` with `initialSpend`; from `@future-agi/omega-core/testing`: `startFakeOpenAIServer`, `createLiveModel` |
| `39-crash-safe-workflow/index.mjs` | `defineWorkflow`, `inputStep`, `toolStep` (with `retry`), `agentStep`, `outputStep`, `AgentWorkflowRunner` (`run`, `resume`, `onEvent`), `OmegaRuntime`, `ToolRegistry`, `ProviderRegistry`, the `workflow.checkpointed` event; from `/testing`: `liveOrScripted` |
| `45-triage-handoff-desk/index.mjs` | `createOmega`, `agent` (`handoffs`, `handoffPolicies` with `requireApproval`), `OMEGA_HANDOFF_TOOL_NAME`, `app.run(id, input, { maxHandoffs, history })`, `metadata.handoffBlocked` |
| `52-supervise-cli-subagents/index.mjs` | `createShellSubagentProfile`, `LocalSandbox({ mode: "local", root, inheritEnv: false })`, `CommandSubagentRunner.run`, `SubagentSupervisor` (`start`, `wait`, `cancel`, `dispose`), `FileSubagentSessionStore` (`list`) |
| `41-nightly-scheduled-agent/index.mjs` | Only the pattern of one epoch per night, keyed on its due time; none of its APIs. Its `omega durable-task due-run` and `omega worker` commands drain agent specs with echo, chat-completions or Anthropic models only, so they cannot run our TypeScript crew. |

Excluded as off-recipe (IP-Q1), although they exist in 1.5.0: `DurableRunController`, `FileDurableRunStore`, `DurableRunWorker`, `sweepStaleSessions`, `supervisorId`.

## §4 Requirements check

Every row of the PLAN.md requirements checklist, mapped to its task.

| # | Requirement | Task |
| --- | --- | --- |
| 1 | Every team member registered | T8.2 (human) |
| 2 | Public repo started during the hackathon | T2.1, T2.2 |
| 3 | Tirion is the main build tool | All tasks built in Tirion; T8.1 lists AI tools |
| 4 | Agents run on Omega | T3.2–T3.4, T4.3, T4.10, T5.1, T6.1 |
| 5 | SonarQube Cloud gate passing on main, on real code | T2.2 |
| 6 | Clear agent roles | T4.1–T4.9, T6.1 |
| 7 | Readable, timestamped run log in `runs/` | T2.4 |
| 8 | Agents rely on Tirion and SonarQube to check work | T4.6, T4.8, T4.9 |
| 9 | Pull-the-plug: resume, no repeated work | T5.1–T5.5 |
| 10 | 6+ hours unattended | T7.1, T7.2 |
| 11 | Demo video, 3 minutes or less | T8.2 |
| 12 | README | T8.1 |
| 13 | Submit the SonarQube Cloud link | T8.2 |
| 14 | Submit the 6-hour run log | T7.2, T8.2 |
| 15 | Feedback form | T8.2, from `notes/friction.md` |
| 16 | Project page on WeMakeDevs | T8.2 |
| 17 | Own time and computer | T8.2 (human) |
| 18 | Bonus: best morning report | T6.1 |
| 19 | Bonus: social posts | T8.2 |
| 20 | Draw: star Omega | T8.2 |

Gaps found in PLAN.md and how they were closed:

- No visible "SonarQube issues found and fixed" step: T4.8 (IP-Q3).
- Judges could not run pull-the-plug without our keys: T5.5 and T8.1 (IP-Q4).
- Off-recipe durable-run APIs: replaced by T3.3, T5.1 and T5.2 (IP-Q1).
- No AI Studio Gemini provider in omega-core (its Gemini providers are Vertex-only): T3.4 (IP-Q2).
- A direct setup push would break the AGENTS.md push rule: the setup goes in as a PR (T2.5).

## §5 Open items

External dependencies, not open decisions:

1. Tirth imports `TirthNandha/Vampires-Agents` into SonarQube Cloud (CI-based analysis) and adds `SONAR_TOKEN` as a repository secret.
2. Settled on 19 Dec: automatic pm2 restarts are used (decision 9).
3. T3.1 is done; what is still unverified is listed in `notes/spike-tirion.md`.
4. The second target is decided after the T4.12 dry run.
5. Gemini's OpenAI-compatible endpoint URL is taken from Google's docs; no live call has been made yet.

## §6 Crash precautions (required before any unattended night)

A restart is the last resort. The aim is that the crew never needs one.

| Risk | Precaution | Task | Proven by |
| --- | --- | --- | --- |
| One item's error ends the night | Each item runs inside its own error boundary: log, park, go to the next | T4.10, T5.1 | A step that throws leaves the queue running |
| An unhandled error leaves the crew half alive | Handlers for `uncaughtException` and `unhandledRejection` log one redacted line and exit non-zero | T5.3 | Child-process test |
| A network call hangs or fails | Every `gh`, git, npm, Sonar and Gemini call has a timeout and limited retries with backoff; Tirion exit 75 is retried | T4.1, T4.6 to T4.8 | Fake-failure tests |
| Tirion outlives a killed crew and keeps editing (Omega starts it in its own process group; not yet tested) | On signals, call `runner.stop()`. After `kill -9`, find and stop the old Tirion and reset its worktree before retrying | T5.2, T5.4 | Pull-the-plug checks that no old Tirion is left |
| Two crews run at once | A lock file holding the process ID; a stale lock is taken over | T5.3 | Test |
| One item crashes the crew on every restart | Count attempts per item in the queue state; after 2 crashes, park it | T5.2 | Test |
| pm2 restarts a finished night and spends a second budget | No restart after exit 0; restart delay and a restart cap otherwise | T7.1 | Preflight test of the pm2 config |
| A restart rebuilds and fails | pm2 runs `node dist/main.js` on Node 22, not `npm run nightshift` | T7.1 | Preflight test |
| A restart forgets what was spent | The budget ledger is saved atomically and reloaded | T4.11 | Test |
| The machine is not ready | Preflight refuses to start unless these pass: Node 22, `tirion --version`, writable Omega home, `gh` and Sonar tokens, a live Gemini call, free disk, clean target, started from a normal terminal (not inside a Tirion session) | T7.1 | Preflight tests |
| Sleep or low memory | Mains power, `caffeinate`, other heavy apps closed | T7.1 | Preflight checklist |

Before the official run: the pull-the-plug script passes 10 times and one full trial night finishes with no unplanned restart.
