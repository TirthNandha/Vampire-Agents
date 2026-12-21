import { join, resolve } from "node:path";
import { createNightReport } from "./report/night-report.js";
import type { Budget } from "./budget.js";
import type { Env } from "./config.js";
import { explainRisky, planQueue, runQueueItem, type ItemRunDeps, type PlanDeps } from "./crew.js";
import { acquireLock, finishNight, openNight, type Night } from "./state/night.js";
import { createRunLog, timestamp, type RunLog } from "./tools/log.js";
import { stopMatching, stopRecorded } from "./tools/processes.js";
import type { TirionRunner } from "./tools/tirion.js";
import type { ItemState } from "./workflows/item.js";
import { runNight } from "./workflows/night.js";
import { runWatch } from "./watch.js";

/** The most a cut-off Tirion run is assumed to have cost: the dearest run seen so far. */
const ASSUMED_LOST_USD = 0.45;

export interface SessionTools {
  planDeps: PlanDeps;
  tirion: Pick<TirionRunner, "sweep">;
  budget: Budget;
  items: ItemRunDeps;
  /** Unset writes a report with no agent note and no webhook. */
  report?: ReturnType<typeof createNightReport>;
  /** Fetches the target's base branch and returns its current HEAD revision, for watch mode. */
  fetchBase?: () => Promise<string>;
}

/** A killed crew leaves Tirion and other commands running; stop them before touching anything. */
export function stopOrphans(stateDir: string): number {
  return stopMatching(resolve(stateDir, "tirion-results")) + stopRecorded(join(stateDir, "children"));
}

/** Closes the Tirion sessions a dead crew left open, and charges their unreported cost. */
export async function chargeInterrupted(tirion: SessionTools["tirion"], budget: Budget): Promise<number> {
  const interrupted = await tirion.sweep();
  for (const item of interrupted) {
    budget.recordTirion(item, Math.min(ASSUMED_LOST_USD, budget.remainingUsd(item)));
  }
  return interrupted.length;
}

/** One night: starts a new one, or resumes the unfinished one. */
export async function runSession(options: {
  runsDir: string;
  /** Unset means runs/state. */
  stateDir?: string;
  env: Env;
  open: (night: Night, log: RunLog) => Promise<SessionTools>;
  maxItems?: number;
  /** Keeps watching open PRs and the base branch until the night has run at least this many hours. */
  minHours?: number;
  watchIntervalMinutes?: number;
  orphans?: (stateDir: string) => number;
}): Promise<ItemState[]> {
  const { runsDir, env, open, maxItems, minHours, watchIntervalMinutes, orphans = stopOrphans } = options;
  const stateDir = options.stateDir ?? join(runsDir, "state");
  const release = acquireLock(join(stateDir, "crew.lock"));
  try {
    const at = timestamp(new Date());
    const night = openNight(stateDir, { date: at.slice(0, 10), key: at.replaceAll(/\D/g, "").slice(0, 14) });
    const log = createRunLog({ runsDir, night: night.date, env });
    const stopped = orphans(stateDir);
    const opened = await open(night, log);
    const { planDeps, tirion, budget, items } = opened;
    const report = opened.report ?? createNightReport({ runsDir, date: night.date, budget, log });
    const interrupted = await chargeInterrupted(tirion, budget);
    log.write(
      night.resumed
        ? {
            kind: "RESUME",
            message: `unfinished night found; stopped ${stopped} left-over process(es), ${interrupted} Tirion run(s) cut off`
          }
        : { kind: "START", message: "new night" }
    );
    const writeFullReport = async (done: ItemState[], queue: Parameters<typeof report>[1]) =>
      report(done, await explainRisky(queue, items));
    let ranItems = 0;
    let states = await runNight({
      night,
      stateDir,
      plan: () => planQueue(planDeps),
      runItem: (item, about) => {
        ranItems += 1;
        return runQueueItem(item, about, items);
      },
      canStartItem: () => budget.canStartItem(),
      report: writeFullReport,
      log,
      ...(maxItems === undefined ? {} : { maxItems })
    });
    if (minHours !== undefined && minHours > 0) {
      states = await runWatch({
        night,
        stateDir,
        minHours,
        ...(watchIntervalMinutes === undefined ? {} : { intervalMs: watchIntervalMinutes * 60_000 }),
        budget,
        repo: items.item.repo,
        github: items.item.github,
        sonar: items.item.sonar,
        plan: () => planQueue(planDeps),
        runItem: (item, about) => {
          ranItems += 1;
          return runQueueItem(item, about, items);
        },
        report: writeFullReport,
        log,
        ...(items.item.knownCiFailures ? { knownCiFailures: items.item.knownCiFailures } : {}),
        ...(opened.fetchBase ? { fetchBase: opened.fetchBase } : {})
      });
    }
    finishNight(stateDir, night);
    const note =
      ranItems === 0 && states.length > 0
        ? " (all items were already completed earlier — run \"npm run reset\" to re-run them)"
        : "";
    log.write({ kind: "END", message: `night finished: ${states.length} items${note}, $${budget.nightUsd().toFixed(2)} spent` });
    return states;
  } finally {
    release();
  }
}
