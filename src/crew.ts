import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writeReport } from "./agents/reporter.js";
import { triageItem, type TriageDeps } from "./agents/triage.js";
import { buildQueue, rankQueue, type Queue } from "./queue.js";
import { writeJsonAtomic } from "./state/atomic.js";
import { nodeEngineOf, scout } from "./tools/audit.js";
import type { Baseline } from "./tools/baseline.js";
import type { Run } from "./tools/exec.js";
import type { RunLog } from "./tools/log.js";
import { runItem, type ItemDeps, type ItemState } from "./workflows/item.js";

export interface PlanDeps {
  targetDir: string;
  baseline: Baseline;
  exec: Run;
  stateDir: string;
}

const queueFile = (stateDir: string) => join(stateDir, "queue.json");

/** Scout, then the ranked queue. It costs nothing: no model is called. */
export async function planQueue(deps: PlanDeps): Promise<Queue> {
  const { targetDir, baseline, exec, stateDir } = deps;
  const report = await scout({ dir: targetDir, exec });
  const queue = await buildQueue(report, {
    node: baseline.node,
    baselineFailures: baseline.tests.failing,
    engineOf: (name, version) => nodeEngineOf({ dir: targetDir, exec, name, version })
  });
  const ranked = { items: rankQueue(queue.items), parked: queue.parked };
  writeJsonAtomic(queueFile(stateDir), ranked);
  return ranked;
}

export function describeQueue(queue: Queue): string {
  return [
    `${queue.items.length} items to attempt, ${queue.parked.length} parked`,
    ...queue.items.map((item) => `  ${item.id}: ${item.from} -> ${item.to} (${item.severity ?? item.kind})`),
    ...queue.parked.map((item) => `  parked ${item.name} ${item.from}: ${item.reason}`)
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
  deps.log.write({ kind: "START", item: about, message: "triage" });
  const triage = await triageItem(item, deps.triage);
  deps.log.write({
    kind: "STEP",
    item: about,
    step: "triage",
    message: `${triage.verdict ?? "not needed"}: ${triage.reason}`
  });

  const state = await runItem(item, triage, {
    ...deps.item,
    log: (step, message) =>
      deps.log.write({ kind: message.startsWith("parked") ? "PARK" : "STEP", item: about, step, message })
  });
  writeReport(deps.reportFile, [state]);
  deps.log.write({
    kind: "END",
    item: about,
    message: `${state.status}, spent $${deps.item.budget.itemUsd(item.id).toFixed(2)} on this item`
  });
  return state;
}
