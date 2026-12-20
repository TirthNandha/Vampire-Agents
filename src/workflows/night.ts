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
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Queue, QueueItem } from "../queue.js";
import { writeJsonAtomic } from "../state/atomic.js";
import type { Night } from "../state/night.js";
import type { LogItem, RunLog } from "../tools/log.js";
import { needsCiRepair, stateFile, type ItemState } from "./item.js";

/** An item that was cut off this many times is left for a person. */
export const MAX_CRASHES = 2;

const PERMANENT_PARK =
  /nothing to change|still vulnerable after an override|no fix in its major version|npm did not install|test guard:|^cut off \d+ times/;
const TRANSIENT_PARK =
  /timed out|gave no result in|did not finish in time|exited 75|\b(?:429|502|503|504)\b|ECONN|ENOTFOUND|ETIMEDOUT|socket hang up|network|budget is used up|no budget left/i;

/** True when a parked item failed due to a temporary outage, timeout or yesterday's budget cap, so a new night may retry it. */
export function isTransientPark(state: ItemState | undefined): boolean {
  if (state?.status !== "parked" || !state.reason) return false;
  return !PERMANENT_PARK.test(state.reason) && TRANSIENT_PARK.test(state.reason);
}

/** Clears a transient-parked item's saved state and crash count so it can run cleanly again. */
export function clearItemAttempt(stateDir: string, id: string): void {
  rmSync(stateFile(stateDir, id), { force: true });
  rmSync(join(stateDir, "starts", `${id}.json`), { force: true });
}

export interface NightDeps {
  night: Night & { resumed?: boolean };
  stateDir: string;
  /** The Scout step: builds and saves the queue. */
  plan: () => Promise<Queue>;
  /** Runs one item from triage to pull request. */
  runItem: (item: QueueItem, about: LogItem) => Promise<ItemState>;
  canStartItem: () => boolean;
  report: (states: ItemState[], queue: Queue) => unknown;
  log: RunLog;
  maxItems?: number;
}

function readJson<T>(file: string): T | undefined {
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : undefined;
}

export function savedState(stateDir: string, id: string): ItemState | undefined {
  return readJson<ItemState>(stateFile(stateDir, id));
}

const logItem = (item: QueueItem, index: number, total: number): LogItem => ({
  index: index + 1,
  total,
  pkg: item.name,
  from: item.from,
  to: item.to
});

/**
 * Runs the items one at a time. Each item saves its own state after every step, and counts its
 * starts, so a restart skips finished items and runs the cut-off one again.
 */
async function drain(queue: Queue, deps: NightDeps): Promise<void> {
  const { stateDir, log } = deps;
  const { items } = queue;
  // Finished items are not dispatched again, so say here that they are left alone
  items.forEach((item, index) => {
    const saved = savedState(stateDir, item.id);
    if (saved && saved.status !== "running" && !needsCiRepair(saved)) {
      log.write({ kind: "STEP", item: logItem(item, index, items.length), step: "skip", message: `already ${saved.status}` });
    }
  });
  const total = items.length;
  let budgetStopped = false;

  const runOne = async (item: QueueItem, index: number) => {
    const { id } = item;
    const about = logItem(item, index, total);
    const saved = savedState(stateDir, id);
    if (saved && saved.status !== "running" && !needsCiRepair(saved)) return { status: saved.status };
    const starts = join(stateDir, "starts", `${id}.json`);
    const crashes = readJson<{ starts: number }>(starts)?.starts ?? 0;
    const park = (reason: string) => {
      // Never orphan an already-opened pull request when an item hits the crash cap or throws
      const status = saved?.pr ? "needs_human" : "parked";
      const state: ItemState = { id, name: item.name, from: item.from, to: item.to, ...saved, status, reason };
      writeJsonAtomic(stateFile(stateDir, id), state);
      log.write({ kind: "PARK", item: about, message: reason });
      return { status: state.status };
    };
    if (crashes >= MAX_CRASHES) return park(`cut off ${crashes} times, so a person should look`);
    if (!deps.canStartItem()) {
      if (!budgetStopped) {
        log.write({ kind: "BUDGET-STOP", message: "the night's budget is used up; no new items" });
        budgetStopped = true;
      }
      return { status: "not_started" };
    }
    if (crashes > 0) {
      log.write({ kind: "RETRY", item: about, message: `running again after being cut off ${crashes} time(s)` });
    }
    writeJsonAtomic(starts, { starts: crashes + 1 });
    try {
      return { status: (await deps.runItem(item, about)).status };
    } catch (error) {
      // One item's error never ends the night
      return park((error as Error).message);
    }
  };

  for (const [index, item] of items.entries()) {
    await runOne(item, index);
  }
}

const checkpointFile = (stateDir: string, night: Night) => join(stateDir, `night-${night.date}.json`);

/**
 * The night as an Omega workflow: scout, items, report. Every checkpoint is saved, so a restarted
 * process carries on from the step it was in (cookbook recipe 39).
 */
export async function runNight(deps: NightDeps): Promise<ItemState[]> {
  const { night, stateDir } = deps;
  const queueFile = join(stateDir, `queue-${night.key}.json`);
  const queue = () => readJson<Queue>(queueFile) as Queue;
  const states = () => queue().items.flatMap((item) => savedState(stateDir, item.id) ?? []);

  const step = (name: string, execute: () => Promise<void>) =>
    tool({
      name,
      description: `Night shift: ${name}`,
      inputSchema: {},
      execute: async () => (await execute(), { done: name })
    });
  const tools = new ToolRegistry();
  tools.register(
    step("scout", async () => {
      if (existsSync(queueFile)) return;
      const planned = await deps.plan();
      if (night.resumed === false) {
        for (const [index, item] of planned.items.entries()) {
          const prior = savedState(stateDir, item.id);
          if (isTransientPark(prior)) {
            clearItemAttempt(stateDir, item.id);
            deps.log.write({
              kind: "RETRY",
              item: logItem(item, index, planned.items.length),
              message: `retrying a transient park from an earlier night: ${prior?.reason}`
            });
          }
        }
      }
      // A limit counts unfinished items. It is saved with the queue, so a restart keeps the same ones.
      let room = deps.maxItems ?? planned.items.length;
      const items = planned.items.filter((item) => {
        const status = savedState(stateDir, item.id)?.status;
        return (status !== undefined && status !== "running") || room-- > 0;
      });
      writeJsonAtomic(queueFile, { ...planned, items });
    })
  );
  tools.register(step("drain", () => drain(queue(), deps)));
  tools.register(step("report", async () => void (await deps.report(states(), queue()))));

  const workflow = defineWorkflow({
    id: "night-shift",
    name: "Night shift",
    steps: [
      inputStep(),
      toolStep("scout", "scout", { arguments: {} }),
      toolStep("drain", "drain", { arguments: {} }),
      toolStep("report", "report", { arguments: {} }),
      outputStep("final", { inputFrom: "nodes.report.content" })
    ]
  }).workflow;

  const file = checkpointFile(stateDir, night);
  const runner = new AgentWorkflowRunner({
    runtime: new OmegaRuntime({ tools }),
    agents: [],
    onEvent: (event) => {
      if (event.kind !== "workflow.checkpointed") return;
      writeJsonAtomic(file, { key: night.key, checkpoint: event.checkpoint });
    }
  });
  const input = { input: { night: night.key } };
  const saved = readJson<{ key: string; checkpoint: Parameters<typeof runner.resume>[2]["checkpoint"] }>(file);
  const result =
    saved?.key === night.key
      ? await runner.resume(workflow, input, { checkpoint: saved.checkpoint })
      : await runner.run(workflow, input);
  if (result.status !== "succeeded") {
    const failed = result.steps.find((entry) => entry.status === "failed");
    throw new Error(`night ${failed?.nodeId ?? "workflow"} failed: ${failed?.error ?? result.status}`);
  }
  return states();
}
