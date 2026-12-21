import {
  AgentWorkflowRunner,
  OmegaRuntime,
  ToolRegistry,
  defineWorkflow,
  inputStep,
  outputStep,
  tool,
  toolStep
} from "@future-agi/omega-core";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { TriageResult } from "../agents/triage.js";
import type { Budget } from "../budget.js";
import type { QueueItem } from "../queue.js";
import { writeJsonAtomic } from "../state/atomic.js";
import type { Run } from "../tools/exec.js";
import { fix, type FixDeps } from "../tools/fixer.js";
import { upgrade, upgradeSubject, type Repo } from "../tools/git.js";
import { ciVerdict, ignoredChecksComment, LABELS, type CiStatus, type GitHub, type PullRequest } from "../tools/github.js";
import { changedTestLines, checkIntegrity, largeCodeChange } from "../tools/integrity.js";
import { poll } from "../tools/poll.js";
import type { Gate, Sonar, SonarIssue } from "../tools/sonar.js";
import { renderTask } from "../tools/template.js";
import type { TestOutcome } from "../tools/tests.js";
import type { TirionRunner } from "../tools/tirion.js";

export const STEPS = ["upgrade", "test", "fix", "draft-pr", "gate", "ci-fix", "sonar-fix", "publish"] as const;
export type Step = (typeof STEPS)[number];

export interface ItemState {
  id: string;
  name: string;
  from: string;
  to: string;
  status: "running" | "ready" | "needs_human" | "parked";
  reason?: string;
  triage?: string;
  worktree?: string;
  tests?: TestOutcome;
  fixAttempts?: number;
  pr?: PullRequest;
  /** Steps that finished, so that a restart does not repeat them. */
  done?: Step[];
  ci?: CiStatus;
  /** CI jobs that failed on the PR but already fail on the base branch, so they were not counted. */
  ciIgnored?: string[];
  /** True when Tirion repaired a failing GitHub Actions CI pipeline on the pull request. */
  ciFixed?: boolean;
  gate?: Gate;
  /** SonarQube issues Tirion fixed after the gate failed. */
  sonarFixed?: string[];
}

export interface ItemDeps {
  repo: Repo;
  exec: Run;
  tirion: Pick<TirionRunner, "run">;
  budget: Budget;
  github: GitHub;
  sonar: Sonar;
  test: (worktree: string) => Promise<TestOutcome>;
  tasksDir: string;
  /** The task file for the failing-tests item. */
  wordingTask?: string;
  /** How Tirion should run the target's tests inside the worktree. */
  testCommand?: string;
  stateDir: string;
  limits: { fixAttempts: number; gateTimeoutMinutes: number };
  /** CI jobs that already fail on the base branch, from the baseline. */
  knownCiFailures?: readonly string[];
  log: (step: Step | "item", message: string) => void;
  poll?: { intervalMs?: number; sleep?: (ms: number) => Promise<void>; now?: () => number };
}

const LOCKFILE_SECTION = /(^|\/)(?:package-lock|npm-shrinkwrap)\.json$|(^|\/)(?:pnpm-lock\.yaml|Cargo\.lock)$/;

/** Strips bulky lockfile hunks before slicing a diff for Tirion, so library and test changes stay visible. */
export function relevantDiff(diff: string, maxChars = 8000): string {
  const sections = diff.split(/^diff --git /m).slice(1);
  const kept = sections.filter((section) => {
    const header = section.split("\n")[0] as string;
    const path = header.slice(header.lastIndexOf(" b/") + 3);
    return !LOCKFILE_SECTION.test(path);
  });
  const chosen = kept.length > 0 ? kept.map((section) => `diff --git ${section}`).join("") : diff;
  return chosen.slice(0, maxChars);
}

const WORDING_SUBJECT = "test: fix the tests that already failed before any upgrade";
const CI_SUBJECT = "fix: resolve CI pipeline failures";
const SONAR_SUBJECT = "fix: address SonarQube issues";

export function stateFile(stateDir: string, id: string): string {
  return join(stateDir, "items", `${id}.json`);
}

export function loadState(stateDir: string, item: QueueItem): ItemState {
  const file = stateFile(stateDir, item.id);
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8")) as ItemState;
  return { id: item.id, name: item.name, from: item.from, to: item.to, status: "running" };
}

function advisoryLines(item: QueueItem): string {
  return item.advisories.map((a) => `- ${a.severity}: ${a.title} (${a.url})`).join("\n") || "- none";
}

export function pullRequestText(item: QueueItem, state: ItemState): { title: string; body: string } {
  const title = item.kind === "wording" ? WORDING_SUBJECT : upgradeSubject(item);
  const body = [
    "Opened by the night shift. A person merges it; the crew never does.",
    "",
    item.kind === "wording"
      ? "Fixes tests that already failed on this Node version, before any upgrade."
      : `Upgrades \`${item.name}\` from ${item.from} to ${item.to}.`,
    "",
    "**Advisories**",
    advisoryLines(item),
    "",
    `**Reachability:** ${state.triage ?? "not triaged"}`,
    `**Tests against the baseline:** ${state.tests?.summary ?? "not run"}`,
    state.fixAttempts ? `**Fixed by Tirion** in ${state.fixAttempts} attempt(s).` : "**No code fix needed.**"
  ].join("\n");
  return { title, body };
}

/** The tools of the item workflow. Each one checks what is already done before it acts. */
function createSteps(item: QueueItem, deps: ItemDeps): Record<Step, (state: ItemState) => Promise<void>> {
  const { repo, exec, github, sonar, limits, log, tasksDir } = deps;
  const end = (state: ItemState, status: ItemState["status"], reason: string) => {
    state.status = status;
    state.reason = reason;
    log("item", `${status}: ${reason}`);
  };
  const done = async (state: ItemState, subject: string) =>
    (await repo.subjects(state.worktree as string)).includes(subject);
  // The wording item is only done when the baseline failures pass too
  const test = async (worktree: string) => {
    const outcome = await deps.test(worktree);
    const left = item.kind === "wording" ? (outcome.results?.failures ?? 0) : 0;
    return left > 0 ? { ...outcome, ok: false, summary: `${left} tests still fail` } : outcome;
  };
  const fixDeps: FixDeps = { tirion: deps.tirion, budget: deps.budget, repo, test };
  const packageDiff = (diff: string) => relevantDiff(diff, 8000);

  const waitForGate = async (state: ItemState) => {
    const pr = state.pr as PullRequest;
    const sha = await repo.head(state.worktree as string);
    let checks = 0;
    const answer = await poll(
      async () => {
        checks += 1;
        const { ci, ignored } = await ciVerdict(github, sha, deps.knownCiFailures);
        if (!ci) {
          if (checks > 1 && checks % 4 === 1) {
            log("gate", `waiting on GitHub Actions CI for PR #${pr.number} (poll #${checks})...`);
          }
          return undefined;
        }
        const gate = await sonar.gate(pr.number, sha);
        // A failed CI run may never reach the scan, so do not wait for one
        if (!gate && ci === "success") {
          if (checks > 1 && checks % 4 === 1) {
            log("gate", `CI passed on PR #${pr.number}; waiting on SonarQube Cloud analysis...`);
          }
          return undefined;
        }
        return { ci, gate, ignored };
      },
      {
        timeoutMs: limits.gateTimeoutMinutes * 60_000,
        onError: (error) => log("gate", `waiting after a check error: ${(error as Error).message}`),
        ...deps.poll
      }
    );
    delete state.ci;
    delete state.gate;
    delete state.ciIgnored;
    if (answer) state.ci = answer.ci;
    if (answer?.ignored.length) state.ciIgnored = answer.ignored;
    if (answer?.gate) state.gate = answer.gate;
    const ignoredNote = state.ciIgnored ? ` (not counted, already failing on the base branch: ${state.ciIgnored.join(", ")})` : "";
    log("gate", `CI ${state.ci ?? "no result"}${ignoredNote}, SonarQube ${state.gate?.status ?? "no result"}`);
  };

  return {
    async upgrade(state) {
      state.worktree = await repo.prepare(item);
      const problem = await upgrade({ item, worktree: state.worktree, repo, exec });
      if (problem) return end(state, "parked", problem);
      log("upgrade", `${item.branch} installed`);
    },

    async test(state) {
      state.tests = await deps.test(state.worktree as string);
      log("test", `${state.tests.ok ? "PASS" : "FAIL"} ${state.tests.summary}`);
    },

    async fix(state) {
      const wording = item.kind === "wording";
      const message = wording ? WORDING_SUBJECT : `fix: adapt to ${item.name} ${item.to}`;
      if (await done(state, message)) return;
      // The wording item has nothing to fix once the tests that failed before pass, as after a
      // fix made on another machine or under an older commit subject
      if (state.tests?.ok && (!wording || state.tests.results?.failures === 0)) return;
      const result = await fix({
        item,
        worktree: state.worktree as string,
        attempts: limits.fixAttempts,
        message,
        ...(state.tests ? { tests: state.tests } : {}),
        brief: (tests, diff, note) =>
          wording
            ? `${renderTask(deps.wordingTask ?? join(tasksDir, "fix-json-wording.md"), {})}\n${note}`
            : renderTask(join(tasksDir, "fix-tests.md"), {
                name: item.name,
                from: item.from,
                to: item.to,
                advisories: advisoryLines(item),
                testCommand:
                  deps.testCommand ??
                  "node_modules/.bin/mocha --require test/support/env --reporter dot --check-leaks test/ test/acceptance/",
                note,
                diff: packageDiff(diff),
                failures: (tests?.detail ?? "").slice(0, 8000)
              }),
        deps: fixDeps
      });
      state.fixAttempts = result.attempts;
      if (!result.ok) return end(state, "parked", `tests still fail after ${result.attempts} attempts: ${result.reason}`);
      if (result.tests) state.tests = result.tests;
      log("fix", `PASS after ${result.attempts} attempt(s): ${state.tests?.summary}`);
    },

    async "draft-pr"(state) {
      const worktree = state.worktree as string;
      const problems = checkIntegrity(await repo.diff(worktree));
      if (problems.length > 0) return end(state, "parked", `test guard: ${problems.join("; ")}`);
      await github.push(worktree, item.branch);
      state.pr = await github.ensureDraftPullRequest({ branch: item.branch, ...pullRequestText(item, state) });
      log("draft-pr", `PR #${state.pr.number} ${state.pr.url}`);
    },

    gate: waitForGate,

    async "ci-fix"(state) {
      if (state.ci !== "failure") return;
      const worktree = state.worktree as string;
      const testCmd =
        deps.testCommand ??
        "node_modules/.bin/mocha --require test/support/env --reporter dot --check-leaks test/ test/acceptance/";
      if (!(await done(state, CI_SUBJECT))) {
        if (!github.ciFailureLogs) return;
        const failures = await github.ciFailureLogs(await repo.head(worktree));
        if (!failures.trim()) return;
        const result = await fix({
          item,
          worktree,
          attempts: Math.min(2, limits.fixAttempts),
          message: CI_SUBJECT,
          ...(state.tests ? { tests: state.tests } : {}),
          brief: (_tests, _diff, note) =>
            renderTask(join(tasksDir, "fix-ci.md"), {
              name: item.name,
              from: item.from,
              to: item.to,
              failures,
              testCommand: testCmd,
              note
            }),
          deps: fixDeps
        });
        state.fixAttempts = (state.fixAttempts ?? 0) + result.attempts;
        if (!result.ok) return log("ci-fix", `no fix: ${result.reason}`);
        if (result.tests) state.tests = result.tests;
        state.ciFixed = true;
        log("ci-fix", `fixed CI pipeline in ${result.attempts} attempt(s)`);
      }
      await github.push(worktree, item.branch);
      await waitForGate(state);
    },

    async "sonar-fix"(state) {
      if (state.gate?.status !== "ERROR" || state.ci === "failure") return;
      const worktree = state.worktree as string;
      const pr = state.pr as PullRequest;
      if (!(await done(state, SONAR_SUBJECT))) {
        const issues = await sonar.issues(pr.number);
        const describe = (i: SonarIssue) => `${i.rule} ${i.file}:${i.line ?? "?"} ${i.message}`;
        const targets = issues.map(describe);
        if (targets.length === 0 && sonar.qualityGaps && state.gate.failed.some((c) => /coverage|duplicated/i.test(c))) {
          const gaps = await sonar.qualityGaps(pr.number);
          targets.push(...(gaps.length > 0 ? gaps : state.gate.failed));
        }
        if (targets.length === 0) return;
        const conditions = state.gate.failed.join("\n");
        const result = await fix({
          item,
          worktree,
          attempts: 1,
          message: SONAR_SUBJECT,
          brief: (_tests, _diff, note) =>
            renderTask(join(tasksDir, "fix-sonar.md"), {
              name: item.name,
              from: item.from,
              to: item.to,
              conditions,
              issues: targets.map((t) => `- ${t}`).join("\n"),
              note
            }),
          deps: fixDeps
        });
        if (!result.ok) return log("sonar-fix", `no fix: ${result.reason}`);
        state.sonarFixed = targets;
        log("sonar-fix", `fixed ${targets.length} issue(s)`);
      }
      await github.push(worktree, item.branch);
      await waitForGate(state);
    },

    async publish(state) {
      const pr = state.pr as PullRequest;
      const diff = await repo.diff(state.worktree as string);
      const changed = changedTestLines(diff);
      const rewrite = largeCodeChange(diff);
      let reason: string | undefined;
      if (state.ci === "failure") reason = "CI failed";
      else if (state.gate?.status === "ERROR") reason = `quality gate failed: ${state.gate.failed.join(", ")}`;
      else if (!state.ci || !state.gate) reason = `CI or SonarQube gave no result in ${limits.gateTimeoutMinutes} minutes`;
      else if (item.kind === "wording" || changed.length > 0) {
        reason = "it changes what existing tests expect, so a person must approve it";
      } else if (rewrite) {
        reason = `${rewrite}, so a person must review the code`;
      }

      if (reason) {
        const lines = changed.slice(0, 60).join("\n");
        const shown = lines ? `\n\nChanged lines in existing tests:\n\n\`\`\`diff\n${lines}\n\`\`\`` : "";
        await github.comment(pr, `Needs you: ${reason}.${shown}`);
        await github.setLabel(pr, LABELS.needsHuman);
        return end(state, "needs_human", reason);
      }
      if (state.ciIgnored) await github.comment(pr, ignoredChecksComment(state.ciIgnored));
      await github.markReady(pr);
      await github.setLabel(pr, LABELS.ready);
      end(state, "ready", `PR #${pr.number} passed CI and the quality gate`);
    }
  };
}

/** True when a draft PR stopped on CI failure before the `ci-fix` step had a chance to repair it. */
export function needsCiRepair(state: ItemState | undefined): boolean {
  return Boolean(state && state.status === "needs_human" && state.reason === "CI failed" && !state.done?.includes("ci-fix"));
}

/** Runs one queue item as an Omega workflow. A failure parks this item and never stops the night. */
export async function runItem(item: QueueItem, triage: TriageResult, deps: ItemDeps): Promise<ItemState> {
  const state = loadState(deps.stateDir, item);
  if (needsCiRepair(state)) {
    state.status = "running";
    delete state.reason;
    state.done = (state.done ?? []).filter((step) => step !== "sonar-fix" && step !== "publish");
  }
  if (state.status !== "running") return state;
  const save = () => writeJsonAtomic(stateFile(deps.stateDir, item.id), state);
  state.triage = `${triage.verdict ?? "not needed"}: ${triage.reason}`;
  if (triage.park) {
    state.status = "parked";
    state.reason = triage.park;
    deps.log("item", `parked: ${triage.park}`);
    save();
    return state;
  }

  const steps = createSteps(item, deps);
  const tools = new ToolRegistry();
  for (const step of STEPS) {
    tools.register(
      tool({
        name: step.replace("-", "_"),
        description: `Night shift step: ${step}`,
        inputSchema: {},
        execute: async () => {
          // A step after the item ended has nothing to do
          if (state.status === "running") {
            // The upgrade always runs: it cleans up what a crash left in the worktree
            if (step !== "upgrade" && state.done?.includes(step)) {
              deps.log(step, "already done");
            } else {
              await steps[step](state);
              state.done = [...new Set([...(state.done ?? []), step])];
              // An open pull request is never parked in silence
              if ((state.status as ItemState["status"]) === "parked" && state.pr) {
                state.status = "needs_human";
                await deps.github.comment(state.pr, `Needs you: ${state.reason}.`);
                await deps.github.setLabel(state.pr, LABELS.needsHuman);
              }
              save();
            }
          }
          return { status: state.status };
        }
      })
    );
  }
  const workflow = defineWorkflow({
    id: "night-shift-item",
    name: "Night shift item",
    steps: [
      inputStep(),
      ...STEPS.map((step) => toolStep(step, step.replace("-", "_"), { arguments: {} })),
      outputStep("final", { inputFrom: "nodes.publish.content" })
    ]
  }).workflow;

  let failure: string | undefined;
  try {
    const runner = new AgentWorkflowRunner({ runtime: new OmegaRuntime({ tools }), agents: [] });
    const result = await runner.run(workflow, { input: { itemId: item.id } });
    if (result.status !== "succeeded") {
      const failed = result.steps.find((step) => step.status === "failed");
      failure = `${failed?.nodeId ?? "workflow"} failed: ${failed?.error ?? result.status}`;
    }
  } catch (error) {
    failure = (error as Error).message;
  }
  if (failure && state.status === "running") {
    state.status = state.pr ? "needs_human" : "parked";
    state.reason = failure;
    deps.log("item", `${state.status}: ${failure}`);
    // Best effort: the failure may be GitHub itself
    if (state.pr) await deps.github.setLabel(state.pr, LABELS.needsHuman).catch(() => undefined);
    save();
  }
  if (state.status !== "running" && state.worktree) {
    await deps.repo.release?.(state.worktree);
  }
  return state;
}
