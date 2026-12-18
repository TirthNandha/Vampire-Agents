import { OmegaSpendBudgetExceededError, runAgent, type ModelProvider } from "@future-agi/omega-core";
import { startFakeOpenAIServer } from "@future-agi/omega-core/testing";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BudgetExhaustedError, openBudget } from "../src/budget.js";
import { createAgentModel } from "../src/models.js";

const caps = { maxNightUsd: 2, maxItemUsd: 1 };

describe("openBudget", () => {
  let dir: string;
  let file: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "nightshift-budget-"));
    file = join(dir, "state", "budget.json");
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("caps each item and the night", () => {
    const budget = openBudget({ file, caps });
    budget.recordTirion("qs", 0.25);
    expect(budget.itemUsd("qs")).toBe(0.25);
    expect(budget.remainingUsd("qs")).toBe(0.75);
    expect(budget.canStartItem()).toBe(true);

    budget.recordTirion("qs", 1);
    expect(budget.remainingUsd("qs")).toBe(0);
    budget.recordTirion("send", 0.75);
    expect(budget.remainingUsd("cookie")).toBe(0);
    expect(budget.canStartItem()).toBe(false);
  });

  it.each([undefined, Number.NaN, -1])("charges what the item had left when the cost is %s", (cost) => {
    const budget = openBudget({ file, caps });
    budget.recordTirion("qs", 0.4);
    budget.recordTirion("qs", cost);
    expect(budget.itemUsd("qs")).toBeCloseTo(1);
  });

  it("remembers the spend after a restart", () => {
    openBudget({ file, caps }).recordTirion("qs", 0.5);
    expect(openBudget({ file, caps }).nightUsd()).toBe(0.5);
  });

  it.each(["{}", '{"entries":[{"usd":"1"}]}', "not json"])("refuses the damaged ledger %s", (text) => {
    const damaged = join(dir, "budget.json");
    writeFileSync(damaged, text);
    expect(() => openBudget({ file: damaged, caps })).toThrow();
  });

  describe("agent calls", () => {
    let server: Awaited<ReturnType<typeof startFakeOpenAIServer>>;
    beforeEach(async () => {
      server = await startFakeOpenAIServer({
        turns: [() => ({ content: "done", usage: { inputTokens: 1000, outputTokens: 100 } })]
      });
    });
    afterEach(async () => {
      await server.close();
    });

    const ask = (model: ModelProvider) =>
      runAgent({ name: "Helper", instructions: "Answer.", model: model.id }, "Ready?", { providers: [model] });
    const agent = () => createAgentModel({ apiKey: "local-key", baseUrl: server.baseUrl });

    it("records what the calls cost", async () => {
      const budget = openBudget({ file, caps });
      const result = await budget.spendOnAgent("qs", agent(), ask);
      expect(result.content).toBe("done");
      expect(budget.itemUsd("qs")).toBeCloseTo(0.00225);
    });

    it("refuses a call the item cannot afford, before sending it", async () => {
      const budget = openBudget({ file, caps });
      budget.recordTirion("qs", 0.9999999);
      await expect(budget.spendOnAgent("qs", agent(), ask)).rejects.toBeInstanceOf(OmegaSpendBudgetExceededError);
      expect(server.requests).toHaveLength(0);
    });

    it("does not start when nothing is left", async () => {
      const budget = openBudget({ file, caps });
      budget.recordTirion("qs", 1);
      await expect(budget.spendOnAgent("qs", agent(), ask)).rejects.toBeInstanceOf(BudgetExhaustedError);
    });
  });
});
