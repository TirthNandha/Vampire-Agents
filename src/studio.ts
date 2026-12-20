import {
  InMemoryTraceSink,
  agent,
  chatCompletionsModel,
  createOmega,
  defineWorkflow,
  inputStep,
  outputStep,
  tool,
  toolStep,
  type ModelProvider
} from "@future-agi/omega-core";
import { AGENT_MODEL, GEMINI_BASE_URL } from "./models.js";
import { STEPS } from "./workflows/item.js";

try {
  process.loadEnvFile?.(".env");
} catch {
  // .env is optional so Omega Studio boots cleanly on a keyless clone too
}

export const trace = new InMemoryTraceSink();

const MODEL_ID = "gemini:agent";

const offlineProvider: ModelProvider = {
  id: MODEL_ID,
  supports: ["text"],
  honorsMaxOutputTokens: true,
  hardBudget: { estimateInputTokens: (req) => JSON.stringify(req.messages).length / 4 },
  async generate() {
    return {
      content: JSON.stringify({
        verdict: "reachable",
        reason: "Offline Studio preview (set GEMINI_API_KEY in .env for live Gemini calls)."
      })
    };
  }
};

function resolveProvider(env: Readonly<Record<string, string | undefined>> = process.env): ModelProvider {
  const apiKey = env["GEMINI_API_KEY"];
  return apiKey
    ? chatCompletionsModel({ id: MODEL_ID, model: AGENT_MODEL, baseUrl: GEMINI_BASE_URL, apiKey })
    : offlineProvider;
}

export const triageAgent = agent({
  id: "triage",
  name: "Triage",
  instructions:
    "You triage one dependency upgrade for an unattended night shift. If the facts say RISKY, hand off to maintainer " +
    'with omega_handoff. Otherwise answer with JSON: {"verdict":"reachable"|"not_reachable","reason":"one sentence"}.',
  model: MODEL_ID,
  handoffs: ["maintainer"],
  handoffPolicies: [{ toAgentId: "maintainer", requireApproval: true, purpose: "a change a person must approve" }]
});

export const maintainerAgent = agent({
  id: "maintainer",
  name: "Maintainer",
  instructions: "Human maintainer approval desk for risky major/runtime upgrades.",
  model: MODEL_ID
});

export const reporterAgent = agent({
  id: "reporter",
  name: "Reporter",
  instructions:
    "You are the night shift's Reporter, channelling a witty, sarcastic Hollywood actor or actress hosting an awards-night monologue. " +
    "Summarize the night honestly in 2-3 sentences, leading with what went wrong.",
  model: MODEL_ID
});

export const nightWorkflow = defineWorkflow({
  id: "night-shift",
  name: "Night shift (scout -> drain -> report)",
  steps: [
    inputStep(),
    toolStep("scout", "scout", { arguments: {} }),
    toolStep("drain", "drain", { arguments: {} }),
    toolStep("report", "report", { arguments: {} }),
    outputStep("final", { inputFrom: "nodes.report.content" })
  ]
}).workflow;

export const itemWorkflow = defineWorkflow({
  id: "night-shift-item",
  name: "Night shift item (8-step upgrade, Tirion fix & CI/Sonar gate)",
  steps: [
    inputStep(),
    ...STEPS.map((step) => toolStep(step, step.replace("-", "_"), { arguments: {} })),
    outputStep("final", { inputFrom: "nodes.publish.content" })
  ]
}).workflow;

const previewTools = ["scout", "drain", "report", ...STEPS.map((step) => step.replace("-", "_"))].map((name) =>
  tool({
    name,
    description: `Night shift workflow step: ${name}`,
    inputSchema: {},
    execute: async () => ({ step: name, preview: true, note: "Run `npm run night` for live git/GitHub/Sonar execution." })
  })
);

/** Studio factory: lets `omega dev` inspect and simulate all Night Shift workflows and agents. */
export const app = (studio: Record<string, unknown> = {}) =>
  createOmega({
    ...studio,
    agents: [triageAgent, maintainerAgent, reporterAgent],
    providers: [resolveProvider()],
    tools: previewTools,
    trace
  });
