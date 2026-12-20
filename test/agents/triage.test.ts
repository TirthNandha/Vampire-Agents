import { OMEGA_HANDOFF_TOOL_NAME, type ModelRequest } from "@future-agi/omega-core";
import { liveOrScripted } from "@future-agi/omega-core/testing";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { explainParked, triageItem, type TriageDeps } from "../../src/agents/triage.js";
import { openBudget } from "../../src/budget.js";
import type { QueueItem } from "../../src/queue.js";
import { renderTask } from "../../src/tools/template.js";
import type { TirionRun, TirionTask } from "../../src/tools/tirion.js";

const tasksDir = fileURLToPath(new URL("../../tasks", import.meta.url));

const item: QueueItem = {
  id: "qs-6.15.0",
  kind: "upgrade",
  name: "qs",
  from: "6.7.0",
  to: "6.15.0",
  branch: "nightshift/qs-6.15.0",
  severity: "high",
  shipped: true,
  direct: true,
  advisories: [{ title: "Prototype pollution", url: "https://example/1", severity: "high", range: "<6.7.3" }],
  through: [],
  chains: ["express > qs"],
  copies: []
};

const ran: TirionRun = {
  ok: true,
  status: "succeeded",
  exitCode: 0,
  retryable: false,
  outcome: "completed",
  finalText: "lib/request.js calls qs.parse\nVERDICT: reachable",
  model: "m",
  costUsd: 0.1,
  denials: 0,
  error: undefined
};

describe("triage", () => {
  let dir: string;
  let tasks: TirionTask[];
  let requests: ModelRequest[];
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "nightshift-triage-"));
    tasks = [];
    requests = [];
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const deps = (reply: string | { handoff: string }, run: Partial<TirionRun> = {}): TriageDeps => {
    const turn = (request: ModelRequest) => {
      requests.push(request);
      if (typeof reply === "string") return { content: reply };
      const toolCalls = [{ id: "h1", name: OMEGA_HANDOFF_TOOL_NAME, arguments: { agent: "maintainer", reason: reply.handoff } }];
      return { content: "Handing over.", toolCalls };
    };
    const scripted = liveOrScripted({ scripted: { id: "scripted-triage", turns: [turn, turn] }, env: {} });
    // A hard spend budget only calls providers that can estimate input and honor an output limit, as the real one does
    const model = Object.assign(scripted, {
      honorsMaxOutputTokens: true,
      hardBudget: { estimateInputTokens: () => 100 }
    });
    return {
      tirion: { run: async (task) => (tasks.push(task), { ...ran, ...run }) },
      budget: openBudget({ file: join(dir, "budget.json"), caps: { maxNightUsd: 10, maxItemUsd: 1 } }),
      agent: { model, priceTable: { [model.id]: { inputPerMillionUsd: 1, outputPerMillionUsd: 1 } } },
      targetDir: dir,
      tasksDir
    };
  };

  it("asks Tirion to read the code in ask mode, then takes the agent's verdict", async () => {
    const d = deps('{"verdict":"not_reachable","reason":"only parse is used"}');
    await expect(triageItem(item, d)).resolves.toEqual({ verdict: "not_reachable", reason: "only parse is used" });
    expect(tasks).toMatchObject([{ itemId: item.id, mode: "ask" }]);
    expect(tasks[0]?.prompt).toContain("express > qs");
    expect(tasks[0]?.prompt).toContain("Prototype pollution");
    expect(JSON.stringify(requests[0]?.messages)).toContain("calls qs.parse");
    expect(d.budget.itemUsd(item.id)).toBeGreaterThanOrEqual(0.1);
  });

  it("passes Level-3 dynamic runtime coverage evidence to both Tirion and the Triage agent", async () => {
    const d = {
      ...deps('{"verdict":"reachable","reason":"executed at runtime"}'),
      runtime: async (name: string) => `${name} executed in lib/parse.js (functions called: parse)`
    };
    await expect(triageItem(item, d)).resolves.toEqual({ verdict: "reachable", reason: "executed at runtime" });
    expect(tasks[0]?.prompt).toContain("Dynamic runtime coverage (Level 3): qs executed in lib/parse.js");
    expect(JSON.stringify(requests[0]?.messages)).toContain("Dynamic runtime coverage (Level 3): qs executed in lib/parse.js");
  });

  it("parks an item the agent hands to a person, without waiting for one", async () => {
    const result = await triageItem(item, deps({ handoff: "changes parsing" }));
    expect(result).toEqual({ verdict: "reachable", reason: "changes parsing", park: "changes parsing" });
    expect(requests).toHaveLength(1);
  });

  it.each(["I think so", '{"verdict":"maybe"}'])("treats %s as reachable", async (reply) => {
    await expect(triageItem(item, deps(reply))).resolves.toMatchObject({ verdict: "reachable" });
  });

  it.each([
    [{ shipped: false }, "development dependency"],
    [{ kind: "wording" as const }, "no advisory"]
  ])("spends nothing on %j", async (over, reason) => {
    const result = await triageItem({ ...item, ...over }, deps("unused"));
    expect(result.reason).toContain(reason);
    expect(tasks).toEqual([]);
  });

  it("treats a failed Tirion run as reachable", async () => {
    const result = await triageItem(item, deps("unused", { ok: false, error: "timed out" }));
    expect(result).toEqual({ verdict: "reachable", reason: "not checked (timed out)" });
    expect(requests).toHaveLength(0);
  });

  it("does not start when the item has no budget", async () => {
    const d = deps("unused");
    d.budget.recordTirion(item.id, 1);
    await expect(triageItem(item, d)).resolves.toMatchObject({ reason: "not checked (no budget left)" });
    expect(tasks).toEqual([]);
  });

  it.each([
    [{ costUsd: 1 }, "no budget left"],
    [{ costUsd: 0.9999999 }, "not checked ("]
  ])("survives the agent running out of money after %j", async (run, reason) => {
    const result = await triageItem(item, deps("unused", run));
    expect(result.verdict).toBe("reachable");
    expect(result.reason).toContain(reason);
  });

  it("explains a parked upgrade through the approval route", async () => {
    const parked = { name: "send", from: "0.17.1", shipped: true, reason: "no fix without a new major version" };
    await expect(explainParked(parked, deps({ handoff: "send needs 0.19" }))).resolves.toBe("send needs 0.19");
    await expect(explainParked(parked, deps("fine"))).resolves.toBe(parked.reason);
    const broke = deps("fine");
    broke.budget.recordTirion("parked-send", 1);
    await expect(explainParked(parked, broke)).resolves.toBe(parked.reason);
  });
});

describe("renderTask", () => {
  it("fails on a place with no value", () => {
    const dir = mkdtempSync(join(tmpdir(), "nightshift-task-"));
    const file = join(dir, "t.md");
    writeFileSync(file, "{{a}} and {{b}}");
    expect(() => renderTask(file, { a: "1" })).toThrow("no value for {{b}}");
    expect(renderTask(file, { a: "1", b: "{{a}}" })).toBe("1 and {{a}}");
    rmSync(dir, { recursive: true, force: true });
  });
});
