# Long-Running Agent Flows, Failure Modes, Fixes & Feature Roadmap

This document covers four things for **Vampires-Agents ("Upgrade and Security Night Shift")**:

1. **Research on long-running autonomous agent flows** and every major failure mode that occurs when agents run unattended for hours across external tools, subagents, Git, CI, and cloud gates.
2. **Current issues found & fixed in this repository**, plus remaining architectural limits.
3. **Features to introduce next**, ranked by impact on unattended reliability and hackathon scoring.
4. **Master checklist** covering reliability fixes, feature work, the 6-hour overnight run, and final submission.

---

## §1. Research: Long-Running Agent Flows & What Can Go Wrong

### 1.1 Findings From Primary Research

Long-horizon autonomous coding systems fail differently from short single-turn chat agents. Across recent empirical studies and production engineering post-mortems, four primary sources capture the core failure surfaces:

1. **Session discontinuity, premature victory & dirty handoffs — Anthropic, *Effective harnesses for long-running agents* (Nov 26, 2025, <https://www.anthropic.com/research/effective-harnesses-for-long-running-agents>):**
   - Context compaction alone does not make an agent reliable over hours. Agents working across long horizons exhibit three recurring pathologies: *(a)* attempting too much in one pass and exhausting context or time mid-edit, leaving half-implemented, undocumented state; *(b)* restarting into a partially completed workspace and declaring the job prematurely done; and *(c)* marking work "passing" after superficial checks without end-to-end verification.
   - Reliable harnesses isolate work into **one discrete item per unit of progress**, persist structured **JSON state files** (which models and harnesses corrupt far less easily than free-form prose), commit working states to Git so bad edits can be cleanly reverted, and enforce objective verification before marking an item complete.

2. **Decoupling brain, hands, and durable session state — Anthropic, *Scaling Managed Agents with stable interfaces* (Apr 8, 2026, <https://www.anthropic.com/research/managed-agents>):**
   - Coupling the orchestrator ("brain"), execution environment ("hands"), and state history ("session") inside a single fragile runtime turns the process into a "pet": if it hangs or dies, progress and observability vanish together, and credentials inside the execution environment are exposed to any untrusted code the agent runs.
   - Durable long-running systems externalize the **session & checkpoint log** outside the process and context window so crashed workers are replaceable ("cattle"), and enforce a **hard credential boundary** where repository push tokens live outside the sandbox where generated or third-party code runs.

3. **Empirical multi-agent failure taxonomy — UC Berkeley MAST, *Why Do Multi-Agent LLM Systems Fail?* (Cemri, Pan et al., Apr 22, 2025, <https://arxiv.org/html/2503.13657v2>):**
   - Across 14 failure modes studied in multi-agent traces, failures cluster into three categories:
     - **FC1 — System Design & Specification Issues (~44.2%):** Step repetition (`FM-1.3`), disobeying task or role constraints (`FM-1.1`, `FM-1.2`), context loss (`FM-1.4`), and unawareness of stopping/termination criteria (`FM-1.5`).
     - **FC2 — Inter-Agent Misalignment (~32.3%):** Proceeding on wrong assumptions when nobody is available to clarify (`FM-2.2`), task derailment (`FM-2.3`), withholding/losing error context across handoffs (`FM-2.4`), and reasoning-action mismatch (`FM-2.6`).
     - **FC3 — Task Verification Failures (~23.5%):** Premature termination (`FM-3.1`) and superficial or incorrect verification (`FM-3.2`, `FM-3.3`) where a verifier checks only that a command ran rather than validating behavioral invariants.

4. **Adversarial & autonomy risks — OWASP GenAI Security Project, *OWASP Top 10 for Agentic Applications* (Dec 9, 2025, <https://genai.owasp.org/2025/12/09/owasp-top-10-for-agentic-applications-the-benchmark-for-agentic-security-in-the-age-of-autonomous-ai/>) & *AI Agent Security Cheat Sheet* (<https://cheatsheetseries.owasp.org/cheatsheets/AI_Agent_Security_Cheat_Sheet.html>):**
   - Unattended agents operating on external repositories face **ASI01 (Agent Goal Hijack)** via indirect prompt injection in advisories, commit messages, test failure output, or issue descriptions; **ASI02 (Tool Misuse & Denial-of-Wallet loop amplification)**; **ASI03 (Identity & Privilege Abuse)** through leaked environment tokens; **ASI06 (Memory/State Poisoning)**; and **ASI08 (Cascading Failures)** across multi-step pipelines.
   - Because LLMs process instructions and untrusted data in one token stream, prompt rules alone cannot secure an overnight agent: least-privilege sandboxes, non-inherited secrets, immutable config protection, hard spend ledgers, and mechanical post-execution diff validators must enforce boundaries outside the model.

---

### 1.2 Ten Concrete Agent Flows & Failure Modes in Overnight Runs

```mermaid
flowchart LR
  Crash["Kill -9 / Power Loss"] --> Recover["Lock + Orphan Sweep + Atomic Resume"]
  Net["Transient Drop (Exit 75 / 503)"] --> Retry["Bounded Retry + Non-Fatal Gate Poll"]
  Cheat["Reward Hacking / Bad Fix"] --> Guard["Diff & Test Guard -> git reset --hard"]
  Human["Risky / Test Change / >40 LOC"] --> Draft["Draft PR + needs-human (Zero Wait)"]
```

| # | Long-Running Flow | What Goes Wrong in Naive Agents | How `Vampires-Agents` Defends Against It |
| --- | --- | --- | --- |
| **1** | **Transient provider or network drop mid-run** | A 10-second Wi-Fi/ISP blip or provider connection drop (`tirion` exit `75`, HTTP `502`/`503`/`429`) aborts a 20-minute CI/Sonar poll or charges the item's full unknown-cost fallback budget, killing all remaining attempts. | `chatCompletionsModel` retries 429/5xx with jitter; `createTirionRunner` retries exit `75` with backoff (`src/tools/tirion.ts`); `waitForGate` passes `onError` to `poll` (`src/tools/poll.ts`, `src/workflows/item.ts`) so transient check errors log and keep polling until the 20-minute deadline. |
| **2** | **Hard crash (`kill -9`) or power loss mid-side-effect** | Process dies *after* creating a Git commit or GitHub PR, *before* saving state. Restart corrupts half-written JSON, trips over stale `.git/index.lock`, opens duplicate PRs, or orphans an open PR when hitting the crash cap. | `writeJsonAtomic` flushes via `fsyncSync` before `renameSync` (`src/state/atomic.ts`); `prepare` removes stale `index.lock` and picks up remote `nightshift/*` branches (`src/tools/git.ts`); `ensureDraftPullRequest` queries `gh pr list` before `gh pr create`; `night.ts` preserves `saved.pr` as `needs_human` on `MAX_CRASHES`. |
| **3** | **Zombie subagents & orphaned test daemons** | Subagents run in their own process group and keep editing worktrees after the parent dies; test suites spawn background servers that keep `stdout` pipes open (hanging `close`) or hold TCP ports (`EADDRINUSE`). | `stopOrphans` kills lingering Tirion and recorded child process groups on startup (`src/session.ts`, `src/tools/processes.ts`); `exec.ts` kills the entire `-pid` process group as soon as the main child exits (`child.on("exit")`) as well as on timeout. |
| **4** | **Cumulative disk & wallet exhaustion** | 40+ worktrees each keep a 300 MB `node_modules/` folder (`ENOSPC` at 3 AM); retry loops burn unbounded API credits (Denial of Wallet). | `repo.release` deletes `<worktree>/node_modules` as soon as an item reaches a terminal state (`src/tools/git.ts`, `src/workflows/item.ts`); `src/budget.ts` enforces `$1`/item and `$10`/night hard caps persisted after every call. |
| **5** | **Reward hacking / test & config tampering (MAST FC3)** | Coding agent makes tests "pass" by deleting tests, commenting out `it(...)`, adding `.skip`/`.only`/`.todo`/`xtest`, weakening ESLint/coverage/CI configs, or pinning `package.json` back to the vulnerable version. | `checkIntegrity` (`src/tools/integrity.ts`) and `rejections` (`src/tools/fixer.ts`) inspect `git diff --no-renames` after every Tirion attempt, rejecting commented-out tests, `.skip`/`.only`/`.todo`, `x*`, protected CI/Sonar/linter/coverage configs, and any edit to `package.json` / lockfiles, reverting to `start` SHA. |
| **6** | **Timed-out / half-written fix poisoning later attempts** | Attempt 1 times out mid-file-write leaving syntax errors or stray files; Attempt 2 inherits a broken worktree and wastes its budget debugging Attempt 1's corruption. | When `!run.ok` (timeout, cancellation, permission failure), `fixer.ts` discards all uncommitted edits back to `start` before running the next attempt. |
| **7** | **Indirect prompt injection & secret exposure (OWASP ASI01/03)** | Malicious text in an advisory, test stack trace, or npm `postinstall` script tries to read `GITHUB_TOKEN`, push to `main`, or alter global `~/.tirion` settings. | `npm install --ignore-scripts` and `core.hooksPath=/dev/null` block untrusted lifecycle code; `cleanEnv` strips `*KEY`/`*TOKEN`/`*SECRET`/`*PASSWORD`/`*WEBHOOK_URL` from target runs; Tirion runs in a `0700` isolated `HOME` with `inheritEnv: false`, `--access workspace`, and `--shell-sandbox required`; `redact()` scrubs logs. |
| **8** | **External CI & base-branch drift** | Target repos with secondary `skipped`/`neutral` GitHub Actions workflows fail naive `conclusion === "success"` checks; merging PR #4 moves `origin/baseline` while other branches are prepared. | `github.ciStatus` accepts `skipped`/`neutral` secondary runs when at least one run succeeded (`src/tools/github.ts`); `git.ts` diffs against `git merge-base` and fast-forwards untouched branches when `baseRef` advances. |
| **9** | **Midnight clock rollover** | A shift starting at `22:30` crosses `00:00`; naive `new Date()` naming splits logs, budgets, and checkpoints across two dates on restart. | `openNight` pins `night.date` and `night.key` in `current-night.json` until `finishNight` (`src/state/night.ts`), so post-midnight crashes resume the exact same log, budget file, and checkpoint. |
| **10** | **Human-decision deadlock at 3 AM** | Agent hits a breaking API change, major bump, large rewrite, or permission prompt and blocks on stdin waiting for a human who is asleep. | Zero blocking prompts: `--prompt-permission-mode fail-on-ask` exits immediately; `requireApproval: true` handoffs in Triage return `handoffBlocked` immediately; test-expectation changes and >40-line / new-file code changes stay as **draft PRs** labelled `night-shift:needs-human` with explanatory comments. |

---

## §2. Current Issues: What Was Found & Fixed vs. What Remains

### 2.1 Long-Running Issues Fixed in Code

| Issue | Files Changed | What Could Go Wrong | How It Is Fixed & Verified |
| --- | --- | --- | --- |
| **1. Tirion exit `75` never retried** | `src/tools/tirion.ts`, `test/tools/tirion.test.ts` | Provider connection drop exited `75` with `costUsd: undefined`, immediately burning 100% of the item's `$1` budget and aborting remaining fix attempts. | `createTirionRunner.run` now retries exit `75` up to `connectionRetries` (default `2`) with linear backoff, preserving accumulated cost. |
| **2. 10-second network blip killed 20-minute gate poll** | `src/tools/poll.ts`, `src/workflows/item.ts`, `test/tools/sonar.test.ts`, `test/workflows/item.test.ts` | `gh` / `sonar` 3-try retry lasted ~6 seconds; any brief outage threw out of `poll` and failed the item permanently. | `poll` accepts `onError`; `waitForGate` logs transient check errors and continues polling until the 20-minute gate deadline. |
| **3. Secondary `skipped` / `neutral` GitHub workflows failed CI** | `src/tools/github.ts`, `test/tools/github.test.ts` | `runs.every(r => r.conclusion === "success")` marked PRs as `CI failed` on any repo with path-filtered or skipped PR workflows. | `ciStatus` passes when at least one completed run is `success` and all others are `success`, `skipped`, or `neutral` (all-skipped still fails). |
| **4. Test-guard bypass via commented-out tests & missing patterns** | `src/tools/integrity.ts`, `test/tools/integrity.test.ts` | Turning `-it('x', fn)` into `+// it('x', fn)` matched `TITLE` on both lines and slipped past `removedTitles`; `.todo`, `xtest`/`xcontext`/`xspecify`, ESLint/c8/nyc configs, and `npm-shrinkwrap.json` were missed. | Commented lines are excluded before matching titles; `DISABLES`, `PROTECTED`, and `NOT_CODE` now cover `.todo`, `x*`, linter/coverage configs, and `npm-shrinkwrap.json`. |
| **5. Crash-cap (`MAX_CRASHES`) orphaned already-opened PRs** | `src/workflows/night.ts`, `test/workflows/night.test.ts` | Two crashes *after* `draft-pr` overwrote `items/<id>.json` with a bare `parked` object, losing `pr` metadata and dropping the PR from **Needs you**. | `night.ts` preserves `...saved` fields and sets `status: "needs_human"` whenever `saved?.pr` exists. |
| **6. Orphaned grandchildren & worktree `node_modules` disk bloat** | `src/tools/exec.ts`, `src/tools/git.ts`, `src/workflows/item.ts`, `test/tools/exec.test.ts`, `test/tools/git.test.ts` | Grandchild processes kept stdio pipes or ports open after child exit; finished worktrees accumulated hundreds of MB of `node_modules` each. | `exec.ts` kills the `-pid` process group on `child.on("exit")` and `settle`; `repo.release` removes `<worktree>/node_modules` once an item finishes. |
| **7. Power-loss state truncation & half-written timed-out fixes** | `src/state/atomic.ts`, `src/tools/fixer.ts`, `test/tools/fixer.test.ts` | `writeJsonAtomic` lacked `fsyncSync` before `renameSync`; timed-out Tirion runs left half-written files in the worktree for the next attempt. | `writeJsonAtomic` flushes with `fsyncSync`; `fixer.ts` discards uncommitted edits back to `start` whenever `!run.ok` before the next try. |
| **8. Earlier same-day reliability & rule fixes** | `src/workflows/night.ts`, `src/tools/tirion.ts`, `src/tools/fixer.ts`, `src/preflight.ts`, `src/crew.ts`, `scripts/night.sh`, `src/status.ts` | Off-recipe Omega APIs, dependency tampering by Fixer, shared user `HOME` in Tirion sandbox, npm < 10 `$name` override failures, Linux sleep inhibition, risky approval handoffs, and live observability. | Rewritten to cookbook-only Omega APIs; Fixer blocks `package.json`/lockfile edits; isolated `0700` `HOME`; bundled `npm` 10; `systemd-inhibit`; `explainRisky`; `npm run status`. |
| **9. Transitive range overrides & lockfile-heavy fixer diffs (F2, F3)** | `src/tools/git.ts`, `src/workflows/item.ts`, `test/tools/git.test.ts`, `test/workflows/item.test.ts` | Exact `pkg@ver` overrides missed parent range specs (`~1.0.1`, `2 \|\| 3`), leaving `minimatch`, `on-headers` and `rimraf` stuck; 8 KB raw diff slices hid `lib/` behind `package-lock.json`. | `majorRange` escalates stuck transitive overrides to `pkg@^major.0.0` and overrides transitive `outdated` packages; `relevantDiff` strips lockfile sections before slicing to 8,000 chars. |
| **10. Cross-night transient parks, 6-hour watch & report parity (F1, F5)** | `src/watch.ts`, `src/workflows/night.ts`, `src/session.ts`, `src/agents/reporter.ts`, `src/report/validate.ts`, `src/crew.ts`, `src/main.ts` | Transiently parked items stayed skipped on new nights; single small targets ended in ~30 min; `nightshift report` omitted saved risky handoffs and dropped trailer notes on first guardrail slip. | `isTransientPark` retries transient parks on fresh nights; `NIGHTSHIFT_MIN_HOURS` runs `runWatch` patrol across 6+ hours; `applySavedRisky` & 2-try `shiftNote` keep rebuilt reports complete. |
| **11. Coverage/duplication Sonar fixes, Level-3 V8 reachability, Node EOL & Ubuntu `runs/` permissions (F4, F6, F7)** | `src/tools/sonar.ts`, `src/workflows/item.ts`, `src/tools/reachability.ts`, `src/agents/triage.ts`, `src/tools/eol.ts`, `src/tools/tirion.ts` | Coverage-only / duplication-only gate failures returned 0 rule issues and skipped `sonar-fix`; Triage lacked dynamic `node_modules` execution evidence; EOL target Node versions were unreported; Ubuntu `umask 0002` created group-writable `runs/` folders. | `sonar.qualityGaps` queries `measures/component_tree` for uncovered/duplicated new lines; `collectRuntimeCoverage` captures V8 / `c8 --exclude-node-modules=false` execution per package; `checkNodeEol` checks `endoflife.date` and renders `Runtime health`; `createTirionRunner` strips `go-w` on `dirname(stateDir)`. |

### 2.2 Remaining Known Limits

1. **Assertion weakening inside added lines & `command` runner granularity:** `checkIntegrity` cannot prove semantically whether an added helper line weakens an assertion (mitigated by holding any modified existing test file as a `needs_human` draft), and the generic `command` test runner treats the entire test command as 1 pass/fail unit.
2. **Ecosystem scope:** npm projects on GitHub only (no yarn, pnpm, or monorepo workspaces), and major-version upgrades remain intentionally parked for human planning.

---

## §3. Features to Introduce (Prioritized Roadmap)

### Priority 1 — High Impact for Unattended 6-Hour Runs

- **F1. Continuous Night-Watch / PR Babysitter Loop (`--min-hours` / `--until`):**
  - After draining the initial upgrade queue across configured targets, transition into a scheduled watch cycle every 20–30 minutes until morning (`--until 06:00` or `--min-hours 6`):
    1. Re-fetch `origin/<baseBranch>`; if a human merged an earlier PR and caused merge conflicts or base drift on open `nightshift/*` PRs, rebase/retest each affected worktree and push.
    2. Re-poll open `needs_human` PRs that previously timed out waiting for slow CI or SonarQube scans, promoting them to `ready` (or triggering `sonar-fix`) once checks arrive.
    3. Re-run `npm audit` once per watch epoch to pick up newly published advisories.
  - Produces genuine, auditable overnight maintenance work across 6+ hours without fake `sleep` padding.

- **F2. Transitive Dependency Override Solver (`src/tools/git.ts`):**
  - Build scoped npm override selectors from `item.chains` (e.g., `{ "mocha": { "minimatch": "3.1.5" } }` or `{ "minimatch": "3.1.5" }` when safe across majors) and apply overrides for non-advisory `outdated` packages when direct `package.json` edits leave `installedCopies` unchanged. Unlocks the remaining parked Express items (`minimatch`, `on-headers`, `rimraf`).

- **F3. Lockfile-Filtered Diff Context for Fixer Prompts (`src/workflows/item.ts`):**
  - Strip `package-lock.json` and `npm-shrinkwrap.json` sections before slicing `diff` to `8000` characters in `fix-tests.md`, keeping `package.json`, `lib/`, and `test/` diffs visible to Tirion on every retry attempt.

### Priority 2 — Verification Depth & Multi-Night Intelligence

- **F4. Coverage & Duplication Sonar-Fix Support (`src/tools/sonar.ts`, `src/workflows/item.ts`):**
  - When `gate.status === "ERROR"` and `issues.length === 0`, query SonarQube Cloud's `api/measures/component_tree` (`uncovered_lines`, `duplicated_lines`) on changed files in the PR and invoke `fix-sonar.md` so Tirion adds missing unit tests or refactors duplicate blocks to turn the gate green.

- **F5. Cross-Night Transient-Failure Auto-Retry (`parkKind: "transient" | "permanent"`):**
  - Tag `ItemState` parks caused by network timeouts, CI/Sonar 20-minute timeouts, or rate limits as `transient`. When `openNight` starts a *new* night (`resumed === false`), automatically reset `transient` parked items (and clear their `starts/<id>.json` counter) while preserving `ready`, `needs_human`, and permanent parks.

- **F6. Level-3 Dynamic Runtime Reachability (`c8 --exclude-node-modules=false`):**
  - Run the target's test suite under V8 coverage with `node_modules` included during Scout/Triage to record which shipped dependencies and files actually execute at runtime, upgrading Triage from static code inspection (Level 2) to dynamic execution proof (Level 3).

### Priority 3 — Ecosystem & Operations Extras

- **F7. Runtime End-of-Life (EOL) Advisory Item (`endoflife.date`):**
  - Query `https://endoflife.date/api/nodejs.json` during Scout, compare against `.nvmrc`, `package.json#engines.node`, and `.github/workflows/*.yml`, and include a dedicated **Runtime health** note in the morning report when the target supports EOL Node versions.

- **F8. Multi-Target Consolidated Morning Digest:**
  - When `scripts/night.sh` runs across 2–4 target configs in one night, generate one combined `runs/<date>/morning-report-all.html` dashboard summarizing every repository side-by-side (in addition to per-target reports).

---

## §4. Master Actionable Checklist

### A. Long-Running Reliability & Agent Boundary Fixes (Code)
- [x] Use only Omega cookbook APIs from recipes `09`, `39`, `41`, `45`, and `52` (`src/workflows/night.ts`, `src/tools/tirion.ts`).
- [x] Retry headless Tirion exit `75` (transient provider connection drop) with backoff before charging unknown-cost fallback budget (`src/tools/tirion.ts`).
- [x] Survive transient Wi-Fi / GitHub / SonarQube errors inside the 20-minute quality-gate polling loop (`src/tools/poll.ts`, `src/workflows/item.ts`).
- [x] Handle `skipped` and `neutral` secondary GitHub Actions workflows in `ciStatus` (`src/tools/github.ts`).
- [x] Block commented-out tests (`+// it(...)`), `.todo`, `xtest`/`xcontext`/`xspecify`, linter/coverage config edits, and Fixer edits to `package.json` / lockfiles (`src/tools/integrity.ts`, `src/tools/fixer.ts`).
- [x] Discard half-written worktree changes when a Tirion attempt times out or fails (`!run.ok`) before retrying (`src/tools/fixer.ts`).
- [x] Preserve open PR metadata (`needs_human` + PR link) if an item hits `MAX_CRASHES` after `draft-pr` (`src/workflows/night.ts`).
- [x] Kill lingering subprocess groups on normal command exit (`child.on("exit")`) as well as timeout (`src/tools/exec.ts`).
- [x] Release `<worktree>/node_modules` after each item finishes to prevent multi-GB disk exhaustion (`src/tools/git.ts`, `src/workflows/item.ts`).
- [x] Flush state writes to disk with `fsyncSync` before atomic rename (`src/state/atomic.ts`).
- [x] Isolate Tirion in a `0700` private `HOME` / `TIRION_HOME` without `GITHUB_TOKEN`, bundle `npm` 10, inhibit sleep on macOS & Linux, and expose `npm run status`.

### B. Features Introduced & Stretch Items Completed
- [x] **F1:** Opt-in continuous Night-Watch / PR Babysitter patrol loop (`NIGHTSHIFT_MIN_HOURS` / `NIGHTSHIFT_WATCH_MINUTES` in `src/watch.ts`) — promotes late-finishing CI/SonarQube PRs, detects base-branch moves & newly unlocked items, and retries transient parks across **6+ continuous hours** without fake `sleep` padding.
- [x] **F2:** Major-floor transitive npm `overrides` escalation & transitive `outdated` override support (`majorRange` in `src/tools/git.ts` for `minimatch`, `on-headers`, `rimraf`).
- [x] **F3:** Lockfile-filtered diff preview (`relevantDiff` in `src/workflows/item.ts`) stripping `package-lock.json` / `npm-shrinkwrap.json` from the 8,000-char Fixer prompt window.
- [x] **F4:** Coverage-only / duplication-only quality-gate fixes (`sonar.qualityGaps` via `api/measures/component_tree` in `src/tools/sonar.ts` + `sonar-fix` in `src/workflows/item.ts`).
- [x] **F5:** Cross-night auto-retry for transient-parked items (`isTransientPark` in `src/workflows/night.ts`) when starting a fresh night, plus standalone report rebuild parity (`applySavedRisky` + 2-try self-correcting `shiftNote`).
- [x] **F6:** Level-3 dynamic runtime reachability (`collectRuntimeCoverage` via `c8 --exclude-node-modules=false` / Node V8 coverage in `src/tools/reachability.ts`, cached per revision and fed into `triageItem`).
- [x] **F7:** Node.js end-of-life (EOL) check against `endoflife.date` (`src/tools/eol.ts`), reading `package.json`, `.nvmrc`, `.travis.yml`, `appveyor.yml`, and `.github/workflows/*.yml`, and rendering `## Runtime health` in the morning report.
- [x] **Live Real-Tirion `kill -9` Drill:** Executed against real headless Tirion `--mode build` (`gemini-4-neon`) mid-edit on `body-parser`; verified detached Tirion orphan cleanup, session charge, finished-step skipping, and 0 duplicate PRs (`notes/pull-the-plug-results.md`).

### C. Pre-Flight & Official 6-Hour Unattended Overnight Run Checklist
- [ ] Ensure enough work is queued for **6+ continuous hours** (either reset Express via `npm run reset -- --close-prs` + add additional old-release forks with `docs/OTHER_REPO.md`, or enable F1 watch mode).
- [ ] Plug machine into AC power and **keep the laptop lid open** (`HandleLidSwitch=suspend` suspends on lid close even on AC).
- [ ] From a **normal terminal** (outside Tirion), verify readiness:
  ```sh
  npm ci
  npm run preflight   # all 14 checks must print "ok"
  ```
- [ ] Launch detached and do **not** interact with or answer any agent for at least 6 hours:
  ```sh
  nohup npm run night -- nightshift.config.json > runs/night.out 2>&1 &
  ```
- [ ] Monitor read-only if needed (`npm run status` or `tail -f "$(ls -t runs/*/night-shift.log | head -1)"`).
- [ ] In the morning, verify timestamps in `runs/<date>/night-shift.log` span **≥ 6 hours**, inspect `runs/<date>/morning-report.html`, scan `runs/` for zero secrets, and commit + push `runs/` to `main`.

### D. WeMakeDevs Night Shift Hackathon Submission Checklist (Due Wed 23 Dec, 11:59 PM IST)
- [x] Public GitHub repository created during the hackathon (`TirthNandha/Vampires-Agents`) with clear README, `.env.example`, and architecture diagram.
- [x] Built with Tirion as the primary coding tool; AI tools documented in `README.md` and `docs/PROMPTS.md`.
- [x] Runs on Omega (`@future-agi/omega-core`, `@future-agi/omega-sdk`, `@future-agi/omega-memory` only; zero `@omega/*` packages).
- [x] SonarQube Cloud quality gate **green (`OK`)** on `main` (`TirthNandha_Vampires-Agents`, >96% coverage, 0 issues, 0 hotspots).
- [x] Pull-the-plug crash & resume drill verified (10/10 recorded in `notes/pull-the-plug-results.md` + automated in CI via `npm run demo:pull-the-plug`).
- [x] Honest, evidence-linked morning report: a handover card plus a six-panel Friends comic episode (`morning-report.md` & `.html` + optional Discord/Slack webhook).
- [ ] Every team member registered on WeMakeDevs (Team Metamorphosis) and `future-agi/omega` starred on GitHub.
- [x] **6+ hour unattended run log** committed in `runs/TirthNandha__excalidraw/2026-12-22/` and linked in `README.md`: 17 h 15 min on Excalidraw, stopped once on purpose for the pull-the-plug test.
- [ ] **Demo video (≤ 3 minutes, aim 2:50)** showing Tirion building, agents working, live pull-the-plug resume, and the morning report.
- [ ] **Tirion & Omega feedback form** submitted using `notes/friction.md`.
- [ ] **X and LinkedIn posts** live tagging `@SonarSource` / Sonar, `@FutureAGI_` / Future AGI, and `@WeMakeDevs` / WeMakeDevs.
- [ ] Submit project page on WeMakeDevs (aim before 6:00 PM IST, Wed 23 Dec) and **do not push to `main` after submitting** while judges evaluate the SonarQube gate.

