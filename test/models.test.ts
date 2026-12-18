import { OmegaSpendBudgetExceededError, runAgent } from "@future-agi/omega-core";
import { startFakeOpenAIServer } from "@future-agi/omega-core/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AGENT_MODEL, createAgentModel } from "../src/models.js";

const turn = () => ({ content: "done", usage: { inputTokens: 1000, outputTokens: 100 } });

describe("createAgentModel", () => {
  let server: Awaited<ReturnType<typeof startFakeOpenAIServer>>;
  beforeEach(async () => {
    server = await startFakeOpenAIServer({ turns: [turn] });
  });
  afterEach(async () => {
    await server.close();
  });

  const ask = async (maxRunUsd: number) => {
    const { model, priceTable } = createAgentModel({ apiKey: "local-key", baseUrl: server.baseUrl });
    return runAgent({ name: "Helper", instructions: "Answer.", model: model.id }, "Ready?", {
      providers: [model],
      spendBudget: { maxRunUsd, priceTable }
    });
  };

  it("calls the cheaper Gemini model and prices the run from our table", async () => {
    const result = await ask(1);
    expect(result.content).toBe("done");
    expect(result.usage?.costUsd).toBeCloseTo(0.00225);
    expect(JSON.stringify(server.requests)).toContain(AGENT_MODEL);
  });

  it("refuses a call the budget cannot cover, before sending it", async () => {
    await expect(ask(0.0000001)).rejects.toBeInstanceOf(OmegaSpendBudgetExceededError);
    expect(server.requests).toHaveLength(0);
  });

  it("refuses to start without a key", () => {
    expect(() => createAgentModel({ apiKey: "" })).toThrow("GEMINI_API_KEY is not set");
  });
});
