import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { writeReport } from "./agents/reporter.js";
import { explainParked, triageItem, type TriageDeps, type TriageResult } from "./agents/triage.js";
import { buildQueue, itemId, rankQueue, type ParkedItem, type Queue, type QueueItem } from "./queue.js";
import { tonight } from "./report/night-report.js";
import { writeJsonAtomic } from "./state/atomic.js";
import { nodeEngineOf, scout } from "./tools/audit.js";
import type { Baseline } from "./tools/baseline.js";
import type { Run } from "./tools/exec.js";
import { readEvents, type LogItem, type RunLog } from "./tools/log.js";
import { runItem, stateFile, type ItemDeps, type ItemState } from "./workflows/item.js";
import { clearItemAttempt, savedState } from "./workflows/night.js";

export interface PlanDeps {
  targetDir: string;
  baseline: Baseline;
  exec: Run;
  stateDir: string;
  /** Unset leaves the failing tests alone; only new failures count. */
  baselineFix?: { id: string; name: string } | undefined;
  /** Optional runtime end-of-life check against endoflife.date. */
  checkEol?: () => Promise<string[]>;
}

const queueFile = (stateDir: string) => join(stateDir, "queue.json");

/** Scout, then the ranked queue. It costs nothing: no model is called. */
export async function planQueue(deps: PlanDeps): Promise<Queue> {
  const { targetDir, baseline, exec, stateDir, baselineFix, checkEol } = deps;
  const report = await scout({ dir: targetDir, exec });
  const queue = await buildQueue(report, {
    node: baseline.node,
    ...(baselineFix ? { baselineFix, baselineFailures: baseline.tests.failing } : {}),
    engineOf: (name, version) => nodeEngineOf({ dir: targetDir, exec, name, version })
  });
  const runtimeHealth = checkEol ? await checkEol() : undefined;
  const ranked: Queue = {
    items: rankQueue(queue.items),
    parked: queue.parked,
    ...(runtimeHealth && runtimeHealth.length > 0 ? { runtimeHealth } : {})
  };
  writeJsonAtomic(queueFile(stateDir), ranked);
  return ranked;
}

export function describeQueue(queue: Queue): string {
  return [
    `${queue.items.length} items to attempt, ${queue.parked.length} parked`,
    ...queue.items.map((item) => `  ${item.id}: ${item.from} -> ${item.to} (${item.severity ?? item.kind})`),
    ...queue.parked.map((item) => `  parked ${item.name} ${item.from}: ${item.reason}`),
    ...(queue.runtimeHealth ?? []).map((line) => `  runtime ${line}`)
  ].join("\n");
}

export interface OneItemDeps extends PlanDeps {
  item: Omit<ItemDeps, "log">;
  triage: TriageDeps;
  log: RunLog;
  reportFile: string;
}

/** Runs one queue item from triage to pull request. */
export async function runOne(id: string, deps: OneItemDeps): Promise<ItemState> {
  const file = queueFile(deps.stateDir);
  const queue = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Queue) : await planQueue(deps);
  const index = queue.items.findIndex((entry) => entry.id === id);
  const item = queue.items[index];
  if (!item) throw new Error(`no queue item ${id}; run the plan command to list them`);
  if (!deps.item.budget.canStartItem()) throw new Error("the night's budget is used up");

  const about = { index: index + 1, total: queue.items.length, pkg: item.name, from: item.from, to: item.to };
  // An explicit `item <id>` command re-attempts a parked item or a PR stuck on CI/gate failure
  const prior = savedState(deps.stateDir, id);
  if (prior?.status === "parked") {
    rmSync(stateFile(deps.stateDir, id), { force: true });
    clearItemAttempt(deps.stateDir, id);
  } else if (prior?.status === "needs_human" && (prior.reason === "CI failed" || prior.reason?.startsWith("quality gate failed"))) {
    writeJsonAtomic(stateFile(deps.stateDir, id), {
      ...prior,
      status: "running",
      done: (prior.done ?? []).filter((s) => s !== "gate" && s !== "ci-fix" && s !== "sonar-fix" && s !== "publish")
    });
  }
  const state = await runQueueItem(item, about, deps);
  const { budget } = deps.item;
  const allStates = queue.items.map((entry) => (entry.id === id ? state : savedState(deps.stateDir, entry.id))).filter((s): s is ItemState => s !== undefined);
  writeReport(deps.reportFile, {
    states: allStates,
    queue: applySavedRisky(queue, deps.stateDir),
    events: tonight(readEvents(deps.log.jsonlFile)),
    spentUsd: budget.nightUsd(),
    capUsd: budget.capUsd,
    tirionRuns: budget.tirionRuns()
  });
  return state;
}

export type ItemRunDeps = Pick<OneItemDeps, "item" | "triage" | "log" | "stateDir">;

/** Attaches any already-saved Triage hand-off notes to parked items, without calling a model. */
export function applySavedRisky(queue: Queue, stateDir: string): Queue {
  const parked = queue.parked.map((entry) => {
    if (!entry.shipped || entry.severity === undefined || entry.reason.includes("; Triage:")) return entry;
    const file = join(stateDir, "triage", `parked-${itemId(entry.name, entry.from)}.json`);
    if (!existsSync(file)) return entry;
    const { handoff } = JSON.parse(readFileSync(file, "utf8")) as { handoff: string };
    return handoff && handoff !== entry.reason ? { ...entry, reason: `${entry.reason}; Triage: ${handoff}` } : entry;
  });
  return { ...queue, parked };
}

/**
 * Shipped advisories that cannot be fixed overnight go down the Triage agent's approval route,
 * which nobody approves at night, so they stay parked for the morning. Each answer is saved, so a
 * restart does not pay for it twice. Returns the queue with the hand-off reasons added.
 */
export async function explainRisky(
  queue: Queue,
  deps: Pick<ItemRunDeps, "triage" | "log" | "stateDir">,
  explain: (entry: ParkedItem) => Promise<string> = (entry) => explainParked(entry, deps.triage)
): Promise<Queue> {
  const parked: ParkedItem[] = [];
  for (const entry of queue.parked) {
    if (!entry.shipped || entry.severity === undefined) {
      parked.push(entry);
      continue;
    }
    const file = join(deps.stateDir, "triage", `parked-${itemId(entry.name, entry.from)}.json`);
    let handoff = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { handoff: string }).handoff : undefined;
    if (handoff === undefined) {
      handoff = await explain(entry);
      writeJsonAtomic(file, { handoff });
      deps.log.write({
        kind: "PARK",
        message:
          handoff === entry.reason
            ? `${entry.name} ${entry.from}: needs a person: ${entry.reason}`
            : `${entry.name} ${entry.from}: Triage handed it to a person, approval needed: ${handoff}`
      });
    }
    parked.push(handoff === entry.reason ? entry : { ...entry, reason: `${entry.reason}; Triage: ${handoff}` });
  }
  return { ...queue, parked };
}

/** Triage, then the item workflow. The verdict is saved, so a restart does not pay for it twice. */
export async function runQueueItem(item: QueueItem, about: LogItem, deps: ItemRunDeps): Promise<ItemState> {
  const { log } = deps;
  const file = join(deps.stateDir, "triage", `${item.id}.json`);
  log.write({ kind: "START", item: about, message: "triage" });
  let triage: TriageResult | undefined = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as TriageResult) : undefined;
  // Re-run triage if an earlier attempt failed to check (e.g. a transient or permission error)
  if (!triage || triage.reason.startsWith("not checked (")) {
    triage = await triageItem(item, deps.triage);
    writeJsonAtomic(file, triage);
  }
  log.write({
    kind: "STEP",
    item: about,
    step: "triage",
    message: `${triage.verdict ?? "not needed"}: ${triage.reason}`
  });

  const state = await runItem(item, triage, {
    ...deps.item,
    log: (step, message) =>
      log.write({ kind: message.startsWith("parked") ? "PARK" : "STEP", item: about, step, message })
  });
  log.write({
    kind: "END",
    item: about,
    message: `${state.status}, spent $${deps.item.budget.itemUsd(item.id).toFixed(2)} on this item`
  });
  return state;
}
