import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Budget } from "./budget.js";
import type { Queue, QueueItem } from "./queue.js";
import { tonight } from "./report/night-report.js";
import { writeJsonAtomic } from "./state/atomic.js";
import type { Night } from "./state/night.js";
import type { Repo } from "./tools/git.js";
import { ciVerdict, ignoredChecksComment, LABELS, type GitHub } from "./tools/github.js";
import { changedTestLines, largeCodeChange } from "./tools/integrity.js";
import { readEvents, type LogItem, type RunLog } from "./tools/log.js";
import type { Sonar } from "./tools/sonar.js";
import { stateFile, type ItemState } from "./workflows/item.js";
import { clearItemAttempt, isTransientPark, savedState } from "./workflows/night.js";

export interface WatchDeps {
  night: Night;
  stateDir: string;
  minHours: number;
  intervalMs?: number;
  budget: Budget;
  repo: Pick<Repo, "head" | "diff">;
  github: Pick<GitHub, "ciStatus" | "failedJobs" | "comment" | "markReady" | "setLabel">;
  sonar: Pick<Sonar, "gate">;
  plan: () => Promise<Queue>;
  runItem: (item: QueueItem, about: LogItem) => Promise<ItemState>;
  report: (states: ItemState[], queue: Queue) => Promise<unknown> | unknown;
  log: RunLog;
  /** CI jobs that already fail on the base branch, from the baseline. */
  knownCiFailures?: readonly string[];
  fetchBase?: () => Promise<string>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const logItem = (item: QueueItem, index: number, total: number): LogItem => ({
  index: index + 1,
  total,
  pkg: item.name,
  from: item.from,
  to: item.to
});

/** When tonight began, read from its START event so a crash mid-watch never resets the 6-hour clock. */
export function nightStartedAt(jsonlFile: string, fallback: number): number {
  const first = tonight(readEvents(jsonlFile))[0];
  const parsed = first ? Date.parse(first.at) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Keeps the crew on patrol after the initial queue drains until `minHours` have elapsed:
 * re-checks PRs whose CI or SonarQube scan had not finished in time, detects base-branch moves
 * or newly published advisories, and retries transient-parked items.
 */
export async function runWatch(deps: WatchDeps): Promise<ItemState[]> {
  const {
    night,
    stateDir,
    minHours,
    intervalMs = 20 * 60_000,
    budget,
    repo,
    github,
    sonar,
    plan,
    runItem,
    report,
    log,
    fetchBase,
    knownCiFailures,
    now = Date.now,
    sleep = (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms))
  } = deps;
  const queueFile = join(stateDir, `queue-${night.key}.json`);
  const readQueue = (): Queue =>
    existsSync(queueFile) ? (JSON.parse(readFileSync(queueFile, "utf8")) as Queue) : { items: [], parked: [] };
  const currentStates = (queue: Queue) => queue.items.flatMap((item) => savedState(stateDir, item.id) ?? []);

  const startedAt = nightStartedAt(log.jsonlFile, now());
  const deadline = startedAt + minHours * 3_600_000;
  let lastBase = fetchBase ? await fetchBase().catch(() => undefined) : undefined;
  let pass = 0;
  let budgetStopLogged = false;

  while (now() < deadline) {
    // Re-checking PRs and the base branch is free, so the watch keeps going; every paid step below checks the budget itself
    if (!budgetStopLogged && !budget.canStartItem()) {
      budgetStopLogged = true;
      log.write({
        kind: "BUDGET-STOP",
        step: "watch",
        message: "the night's budget is used up: no new paid work, still watching open PRs for free"
      });
    }
    const waitMs = Math.min(intervalMs, deadline - now());
    if (waitMs > 0) await sleep(waitMs);
    pass += 1;
    let queue = readQueue();
    let updates = 0;
    let waitingChecked = 0;

    // 1. Re-check draft PRs that timed out waiting for slow CI or SonarQube analysis
    for (const item of queue.items) {
      const state = savedState(stateDir, item.id);
      if (state?.status !== "needs_human" || !state.pr || !state.worktree || !state.reason?.includes("gave no result")) {
        continue;
      }
      waitingChecked += 1;
      try {
        const sha = await repo.head(state.worktree);
        const { ci, ignored } = await ciVerdict(github, sha, knownCiFailures);
        if (!ci) continue;
        const gate = ci === "success" ? await sonar.gate(state.pr.number, sha) : undefined;
        if (ci === "success" && !gate) continue;
        state.ci = ci;
        if (gate) state.gate = gate;
        if (ignored.length > 0) state.ciIgnored = ignored;
        if (ci === "success" && gate?.status === "OK") {
          const diff = await repo.diff(state.worktree);
          const changed = changedTestLines(diff);
          const rewrite = largeCodeChange(diff);
          if (item.kind === "wording" || changed.length > 0) {
            state.reason = "it changes what existing tests expect, so a person must approve it";
          } else if (rewrite) {
            state.reason = `${rewrite}, so a person must review the code`;
          } else {
            if (state.ciIgnored) await github.comment(state.pr, ignoredChecksComment(state.ciIgnored));
            await github.markReady(state.pr);
            await github.setLabel(state.pr, LABELS.ready);
            state.status = "ready";
            state.reason = `PR #${state.pr.number} passed CI and the quality gate`;
            log.write({ kind: "STEP", step: "watch", message: `${item.name}: PR #${state.pr.number} finished late checks and is now ready` });
          }
        } else {
          state.reason = ci === "failure" ? "CI failed" : `quality gate failed: ${gate?.failed.join(", ") ?? "ERROR"}`;
        }
        writeJsonAtomic(stateFile(stateDir, item.id), state);
        updates += 1;
      } catch (error) {
        log.write({ kind: "STEP", step: "watch", message: `${item.name}: check error: ${(error as Error).message}` });
      }
    }

    // 2. Check if the base branch moved (e.g. an earlier PR merged) and re-plan for newly unlocked work
    if (fetchBase) {
      const base = await fetchBase().catch(() => undefined);
      if (base && base !== lastBase) {
        lastBase = base;
        queue = await plan();
        writeJsonAtomic(queueFile, queue);
        for (const [index, item] of queue.items.entries()) {
          if (!budget.canStartItem()) break;
          const saved = savedState(stateDir, item.id);
          if (!saved || saved.status === "running") {
            await runItem(item, logItem(item, index, queue.items.length));
            updates += 1;
          }
        }
      }
    }

    // 3. Retry items parked earlier by a transient outage or timeout
    for (const [index, item] of queue.items.entries()) {
      if (!budget.canStartItem()) break;
      const saved = savedState(stateDir, item.id);
      if (isTransientPark(saved)) {
        clearItemAttempt(stateDir, item.id);
        log.write({
          kind: "RETRY",
          item: logItem(item, index, queue.items.length),
          message: `watch retrying transient failure: ${saved?.reason}`
        });
        await runItem(item, logItem(item, index, queue.items.length));
        updates += 1;
      }
    }

    log.write({
      kind: "STEP",
      step: "watch",
      message: `pass ${pass}: base ${lastBase?.slice(0, 8) ?? "unchanged"}, checked ${waitingChecked} waiting PR(s), ${updates} update(s)`
    });
    if (updates > 0) await report(currentStates(queue), queue);
  }

  return currentStates(readQueue());
}
