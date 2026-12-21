# Project instructions for Tirion

## The project

Vampires-Agents ("Upgrade and Security Night Shift") is our entry for the WeMakeDevs Night Shift hackathon. It is an Omega crew in TypeScript that works overnight on the target repo `express-nightshift`, a fork of Express 4.17.1 with `baseline` as its default branch.

The crew takes the target's vulnerable and outdated dependencies and, for each one:

1. Triages how reachable the vulnerability is: does it ship, is it used, does it run.
2. Upgrades the package on a branch.
3. Runs the tests against a recorded baseline.
4. Asks Tirion to fix any breakage.
5. Opens a draft PR.
6. Marks the PR ready only when the SonarQube Cloud quality gate passes.

Anything else is reverted and parked with notes. A morning report summarises the night.

The full plan, including roles, steps, repo layout, the log format and the risks, is in `docs/PLAN.md`. Read the relevant section before each task.

## Rules

- **Omega packages:** use only `@future-agi/omega-core`, `@future-agi/omega-sdk` and `@future-agi/omega-memory`. Never install anything from the `@omega` scope. Omega's cookbook (https://github.com/future-agi/omega, recipes 09, 39, 41, 45 and 52) imports from `@omega/core`; import the same names from `@future-agi/omega-core`.
- **Runtime:** Node 22.18 or newer, strict TypeScript. Run `nvm use` first (`.nvmrc` pins Node 22).
- **Omega APIs:** use only those shown in cookbook recipes 09, 39, 41, 45 and 52.
- **Models:** Gemini, through `GEMINI_API_KEY`. Tirion fixes use `gemini-4-neon`; the Omega agents use `gemini-4-hydrogen`.
- **Budgets:** $20 per night and $1 per item. Over the item cap, park the item; over the night cap, start no new items and say so in the report.
- **Tests:**
  - Use vitest, with lcov coverage written to `coverage/lcov.info`.
  - Every new module gets tests.
  - Run your SonarQube checks before you finish a task, and keep the quality gate green: no new issues and good coverage on new code.
- **Idempotent steps:** every crew step checks before it acts, so a rerun after a crash does no harm. Before acting, check whether the branch exists, whether the commit is already there, and whether a PR is already open for the branch.
- **Saving progress:** checkpoint after every step, with atomic writes (write a temp file, then rename it). Resuming skips finished steps.
- **Logging:** write one line per step to `runs/`, in the format given in `docs/PLAN.md` Step 4.
- **Target repo safety:**
  - Never push to the target's default branch.
  - Never merge a PR.
  - PRs start as drafts.
  - Never delete, skip or weaken a test to make it pass.
- **Secrets:** read them from environment variables only. Whenever you add a variable, also add it to `.env.example`. Never commit `.env`.
- **Commits:** commit after each working change with a clear message, and never commit failing tests.
- **When unsure:** if the task is ambiguous or needs a decision the plan does not make, do not guess. Stop, and end your answer with a `QUESTIONS:` section.
