import {
  AgentWorkflowRunner,
  DurableRunController,
  DurableRunWorker,
  FileDurableRunStore,
  OmegaRuntime,
  ProviderRegistry,
  ToolRegistry,
  defineWorkflow,
  inputStep,
  outputStep,
  tool,
  toolStep,
  type ModelProvider
} from "@future-agi/omega-core";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Queue, QueueItem } from "../queue.js";
import { writeJsonAtomic } from "../state/atomic.js";
import type { Night } from "../state/night.js";
import type { LogItem, RunLog } from "../tools/log.js";
import { stateFile, type ItemState } from "./item.js";

/** An item that was cut off this many times is left for a person. */
export const MAX_CRASHES = 2;

export interface NightDeps {
  night: Night;
  stateDir: string;
  /** The Scout step: builds and saves the queue. */
  plan: () => Promise<Queue>;
  /** Runs one item from triage to pull request. */
  runItem: (item: QueueItem, about: LogItem) => Promise<ItemState>;
  canStartItem: () => boolean;
  report: (states: ItemState[], queue: Queue) => unknown;
  log: RunLog;
  maxItems?: number;
  /** A running item with no heartbeat for this long was cut off. */
  staleMs?: number;
}

/**
 * A durable run executes an agent, so this model stands in: it calls the item tool once and stops.
 * No model is asked and nothing is spent.
 */
const standIn: ModelProvider = {
  id: "night-shift:dispatch",
  supports: ["text"],
  async generate(request) {
    if (request.messages.some((message) => message.role === "tool")) return { content: "done" };
    return { content: "", toolCalls: [{ id: "dispatch", name: "run_item", arguments: {} }] };
  }
};

export const itemAgent = {
  id: "night-item",
  name: "Night item",
  instructions: "Run the queue item.",
  model: standIn.id,
  tools: ["run_item"]
};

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

/** Submits each item as a durable run and runs them one at a time, saving every step. */
async function drain(queue: Queue, deps: NightDeps): Promise<void> {
  const { night, stateDir, log, staleMs = 3000 } = deps;
  const { items } = queue;
  // Finished items are not dispatched again, so say here that they are left alone
  items.forEach((item, index) => {
    const status = savedState(stateDir, item.id)?.status;
    if (status && status !== "running") {
      log.write({ kind: "STEP", item: logItem(item, index, items.length), step: "skip", message: `already ${status}` });
    }
  });
  const total = items.length;
  let budgetStopped = false;

  const runOne = async (id: string) => {
    const index = items.findIndex((entry) => entry.id === id);
    const item = items[index];
    if (!item) return { status: "unknown" };
    const about = logItem(item, index, total);
    const saved = savedState(stateDir, id);
    if (saved && saved.status !== "running") return { status: saved.status };
    const starts = join(stateDir, "starts", `${id}.json`);
    const crashes = readJson<{ starts: number }>(starts)?.starts ?? 0;
    const park = (reason: string) => {
      const state: ItemState = { id, name: item.name, from: item.from, to: item.to, status: "parked", reason };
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

  const tools = new ToolRegistry();
  tools.register(
    tool({
      name: "run_item",
      description: "Run one queue item",
      inputSchema: {},
      execute: async (_args, context) => runOne(String(context.metadata?.["itemId"]))
    })
  );
  // The journal would refuse to run a cut-off tool again. Running it again is safe here, because
  // every step checks what is already done.
  const runtime = new OmegaRuntime({ tools, providers: new ProviderRegistry().register(standIn), journal: false });
  const store = new FileDurableRunStore(join(stateDir, "durable", `${night.key}.json`));
  const controller = new DurableRunController({ runtime, store, heartbeatIntervalMs: Math.ceil(staleMs / 3) });
  for (const { id } of items) {
    await controller.submitIfAbsent(itemAgent, { input: id, metadata: { itemId: id } }, (runs) =>
      [runs].flat().some((run) => run.input.metadata?.["itemId"] === id)
    );
  }
  // Only this process holds the lock, so a run still marked running was cut off. Wait until it
  // counts as stale, or the worker would pass it over.
  if ((await store.list("running")).length > 0) {
    await new Promise((resolve) => setTimeout(resolve, staleMs));
  }
  await new DurableRunWorker({ controller, recoverStaleAfterMs: staleMs }).run();

  for (const run of await store.list()) {
    if (run.status !== "succeeded") {
      log.write({
        kind: "PARK",
        message: `${String(run.input.metadata?.["itemId"])}: run ${run.status}: ${run.error ?? "no reason"}`
      });
    }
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
