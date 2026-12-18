import { chatCompletionsModel } from "@future-agi/omega-core";

/** Gemini's OpenAI-compatible endpoint, for AI Studio keys. */
export const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai";

/** The cheaper model, for the Triage and Reporter agents. Tirion's fixer model is in src/tools/tirion.ts. */
export const AGENT_MODEL = "gemini-4-hydrogen";

/** Paid tier, USD per million tokens, from https://ai.google.dev/gemini-api/docs/pricing on 19 Dec 2026. */
export const AGENT_PRICE = { inputPerMillionUsd: 1.5, outputPerMillionUsd: 7.5, cacheReadPerMillionUsd: 0.075 };

/** The model provider the Omega agents use, with the price table a spend budget needs. */
export function createAgentModel(options: { apiKey: string | undefined; baseUrl?: string }) {
  const { apiKey, baseUrl = GEMINI_BASE_URL } = options;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not set");
  }
  const model = chatCompletionsModel({ id: "gemini:agent", model: AGENT_MODEL, baseUrl, apiKey });
  return { model, priceTable: { [model.id]: AGENT_PRICE } };
}
