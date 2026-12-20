import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writeReport } from "./agents/reporter.js";
import { explainParked, triageItem, type TriageDeps, type TriageResult } from "./agents/triage.js";
import { buildQueue, itemId, rankQueue, type ParkedItem, type Queue, type QueueItem } from "./queue.js";
import { writeJsonAtomic } from "./state/atomic.js";
import { nodeEngineOf, scout } from "./tools/audit.js";
import type { Baseline } from "./tools/baseline.js";
import type { Run } from "./tools/exec.js";
import type { LogItem, RunLog } from "./tools/log.js";
import { runItem, type ItemDeps, type ItemState } from "./workflows/item.js";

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
  const state = await runQueueItem(item, about, deps);
  const { budget } = deps.item;
  writeReport(deps.reportFile, {
    states: [state],
    queue: { items: [item], parked: [] },
    events: [],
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
  let triage: TriageResult;
  if (existsSync(file)) {
    triage = JSON.parse(readFileSync(file, "utf8")) as TriageResult;
  } else {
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
