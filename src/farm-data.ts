import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import type { SpendEntry } from "./budget.js";
import { loadConfig, runsDirFor, stateDirFor, type Env } from "./config.js";
import { discoverConfigs } from "./dashboard.js";
import { AGENT_MODEL } from "./models.js";
import type { Queue } from "./queue.js";
import { isAlive, type Night } from "./state/night.js";
import { readEvents, redact, secretsFrom, type LogEvent } from "./tools/log.js";
import { FIXER_MODEL } from "./tools/tirion.js";
import { STEPS, type ItemState } from "./workflows/item.js";
import { savedState } from "./workflows/night.js";

export type WorkerId =
  | "foreman"
  | "scout"
  | "triage"
  | "maintainer"
  | "upgrader"
  | "tester"
  | "tirion"
  | "gatekeeper"
  | "reporter";

export type WorkerState = "toiling" | "communicating" | "waiting" | "resting" | "alert";

export type ToolOrigin = "provided" | "builtin";

export type ToolCategory = "omega_workflow" | "mcp_provided" | "omega_builtin" | "tirion_builtin";

export type MessageChannel = "handoff" | "prompt" | "verdict" | "workflow" | "model" | "thinking" | "gate";

export interface FarmWorker {
  id: WorkerId;
  name: string;
  roleTitle: string;
  station: string;
  kind: "omega_workflow" | "omega_agent" | "subagent_labourer" | "tool_worker" | "approval_desk";
  model: string;
  state: WorkerState;
  currentTask: string;
  currentTool?: string | undefined;
  currentToolOrigin?: ToolOrigin | undefined;
  speech: string;
  stats: {
    tasksHandled: number;
    messagesSent: number;
    messagesReceived: number;
    toolCalls: number;
    costUsd: number;
  };
}

export interface AgentMessage {
  id: string;
  at: string;
  from: WorkerId;
  to: WorkerId;
  channel: MessageChannel;
  itemPkg?: string | undefined;
  summary: string;
  body?: string | undefined;
  meta?:
    | {
        model?: string | undefined;
        tokens?: number | undefined;
        costUsd?: number | undefined;
        durationMs?: number | undefined;
        status?: string | undefined;
      }
    | undefined;
}

export interface MessageEdgeSummary {
  from: WorkerId;
  to: WorkerId;
  count: number;
  lastAt: string;
  lastSummary: string;
  channels: MessageChannel[];
}

export interface ToolInventoryItem {
  name: string;
  label: string;
  origin: ToolOrigin;
  category: ToolCategory;
  owner: WorkerId;
  server?: string | undefined;
  description: string;
  used: boolean;
  calls: number;
  successes: number;
  errors: number;
  denials: number;
  totalDurationMs: number;
  avgDurationMs: number;
  lastUsedAt?: string | undefined;
  lastTarget?: string | undefined;
}

export interface ToolCallEvent {
  id: string;
  at: string;
  worker: WorkerId;
  tool: string;
  origin: ToolOrigin;
  category: ToolCategory;
  action: string;
  target: string;
  status: "running" | "ok" | "error" | "denied";
  durationMs?: number | undefined;
  itemPkg?: string | undefined;
  sessionId?: string | undefined;
  detail?: string | undefined;
}

export interface TirionLabourSession {
  sessionId: string;
  mode: "ask" | "build";
  jobKind: "triage-read" | "code-fix" | "ci-fix" | "sonar-fix";
  status: "running" | "completed" | "cancelled" | "failed";
  model: string;
  branch?: string | undefined;
  itemPkg?: string | undefined;
  startedAt: string;
  endedAt?: string | undefined;
  durationMs: number;
  costUsd: number;
  toolCalls: number;
  providedToolCalls: number;
  builtinToolCalls: number;
  denials: number;
  promptExcerpt: string;
  latestThought?: string | undefined;
  verdictExcerpt: string;
}

export interface FarmProjectSnapshot {
  configFile: string;
  repo: string;
  baseBranch: string;
  sonarProjectKey: string;
  runsDir: string;
  stateDir: string;
  nightDate?: string | undefined;
  status: "idle" | "running" | "finished" | "interrupted";
  pid?: number | undefined;
  activeCommands: { pid: number; command: string }[];
  activeItem?:
    | {
        id: string;
        name: string;
        from: string;
        to: string;
        activeStep: string;
        doneSteps: string[];
        prNumber?: number | undefined;
        prUrl?: string | undefined;
      }
    | undefined;
  counts: {
    queued: number;
    ready: number;
    needsHuman: number;
    parked: number;
    running: number;
    riskyHandoffs: number;
  };
  spend: {
    totalUsd: number;
    capNightUsd: number;
    agentUsd: number;
    tirionUsd: number;
  };
  toolSummary: {
    providedTotal: number;
    providedUsed: number;
    providedCalls: number;
    builtinTotal: number;
    builtinUsed: number;
    builtinCalls: number;
    denials: number;
  };
  workers: FarmWorker[];
  edges: MessageEdgeSummary[];
  messages: AgentMessage[];
  toolInventory: ToolInventoryItem[];
  toolCalls: ToolCallEvent[];
  labourSessions: TirionLabourSession[];
}

export interface FarmSnapshot {
  generatedAt: string;
  workflowSteps: readonly string[];
  projects: FarmProjectSnapshot[];
}

interface WorkerBlueprint {
  id: WorkerId;
  name: string;
  roleTitle: string;
  station: string;
  kind: FarmWorker["kind"];
  model: string;
  idleTask: string;
  idleSpeech: string;
}

const WORKER_BLUEPRINTS: readonly WorkerBlueprint[] = [
  {
    id: "foreman",
    name: "Foreman",
    roleTitle: "Omega Workflow Supervisor",
    station: "Farmhouse Dispatch",
    kind: "omega_workflow",
    model: "Omega Recipe 39",
    idleTask: "Watching checkpoints and night ledger",
    idleSpeech: "Checkpoints locked, ledger balanced."
  },
  {
    id: "scout",
    name: "Scout",
    roleTitle: "Field Dependency Harvester",
    station: "Lookout Watchtower",
    kind: "tool_worker",
    model: "npm / pnpm audit",
    idleTask: "Scanning horizon for advisories",
    idleSpeech: "Binoculars ready for vulnerable packages."
  },
  {
    id: "triage",
    name: "Triage",
    roleTitle: "Reachability Botanist",
    station: "Sorting Barn",
    kind: "omega_agent",
    model: AGENT_MODEL,
    idleTask: "Waiting for next suspect crate",
    idleSpeech: "Does it ship, is it called, does it run?"
  },
  {
    id: "maintainer",
    name: "Maintainer",
    roleTitle: "Human Approval Gate",
    station: "Porch Approval Desk",
    kind: "approval_desk",
    model: "Recipe 45 Handoff",
    idleTask: "Holding risky major upgrades for morning",
    idleSpeech: "No major jump crosses this gate at night."
  },
  {
    id: "upgrader",
    name: "Upgrader",
    roleTitle: "Worktree Planter",
    station: "Worktree Greenhouse",
    kind: "tool_worker",
    model: "git worktree + install",
    idleTask: "Greenhouse plots clean",
    idleSpeech: "One isolated branch plot per package."
  },
  {
    id: "tester",
    name: "Tester",
    roleTitle: "Baseline Mill Inspector",
    station: "Watermill Test Bench",
    kind: "tool_worker",
    model: "Baseline Runner",
    idleTask: "Mill wheel steady against baseline",
    idleSpeech: "Every baseline test must stay green."
  },
  {
    id: "tirion",
    name: "Tirion",
    roleTitle: "Headless Blacksmith Fixer",
    station: "Blacksmith Forge",
    kind: "subagent_labourer",
    model: FIXER_MODEL,
    idleTask: "Anvil cool, sandbox ready",
    idleSpeech: "Send me code to read or breakages to forge!"
  },
  {
    id: "gatekeeper",
    name: "Gatekeeper",
    roleTitle: "CI & SonarQube Warden",
    station: "Quality Silo",
    kind: "tool_worker",
    model: "GitHub + SonarQube",
    idleTask: "Guarding draft pull requests",
    idleSpeech: "Only green CI and SonarQube pass the silo."
  },
  {
    id: "reporter",
    name: "Reporter",
    roleTitle: "Morning Rooster Crier",
    station: "Rooster Press",
    kind: "omega_agent",
    model: AGENT_MODEL,
    idleTask: "Press inked for morning handover",
    idleSpeech: "Every claim needs an evidence link."
  }
];

interface ToolSeed {
  name: string;
  label: string;
  origin: ToolOrigin;
  category: ToolCategory;
  owner: WorkerId;
  server?: string | undefined;
  description: string;
}

const PROVIDED_OMEGA_TOOLS: readonly ToolSeed[] = [
  {
    name: "scout",
    label: "scout",
    origin: "provided",
    category: "omega_workflow",
    owner: "scout",
    description: "Custom Omega night tool: runs npm/pnpm audit, outdated, ls and Node EOL checks."
  },
  {
    name: "drain",
    label: "drain",
    origin: "provided",
    category: "omega_workflow",
    owner: "foreman",
    description: "Custom Omega night tool: drains ranked package queue with crash-safe atomic checkpoints."
  },
  {
    name: "report",
    label: "report",
    origin: "provided",
    category: "omega_workflow",
    owner: "reporter",
    description: "Custom Omega night tool: compiles morning handover report, comic, webhook and email."
  },
  {
    name: "upgrade",
    label: "upgrade",
    origin: "provided",
    category: "omega_workflow",
    owner: "upgrader",
    description: "Custom Omega item tool: prepares isolated nightshift/* git worktree and installs fixed version."
  },
  {
    name: "test",
    label: "test",
    origin: "provided",
    category: "omega_workflow",
    owner: "tester",
    description: "Custom Omega item tool: executes target test suite and diffs failures against baseline."
  },
  {
    name: "fix",
    label: "fix",
    origin: "provided",
    category: "omega_workflow",
    owner: "tirion",
    description: "Custom Omega item tool: dispatches Tirion in build mode (up to 3 tries) with test-integrity guard."
  },
  {
    name: "draft_pr",
    label: "draft-pr",
    origin: "provided",
    category: "omega_workflow",
    owner: "gatekeeper",
    description: "Custom Omega item tool: verifies diff integrity, pushes branch and opens idempotent draft PR."
  },
  {
    name: "gate",
    label: "gate",
    origin: "provided",
    category: "omega_workflow",
    owner: "gatekeeper",
    description: "Custom Omega item tool: polls GitHub Actions CI and SonarQube Cloud quality gate."
  },
  {
    name: "ci_fix",
    label: "ci-fix",
    origin: "provided",
    category: "omega_workflow",
    owner: "tirion",
    description: "Custom Omega item tool: fetches failing GitHub Actions logs and dispatches Tirion repair."
  },
  {
    name: "sonar_fix",
    label: "sonar-fix",
    origin: "provided",
    category: "omega_workflow",
    owner: "tirion",
    description: "Custom Omega item tool: fetches SonarQube PR violations/gaps and dispatches Tirion repair."
  },
  {
    name: "publish",
    label: "publish",
    origin: "provided",
    category: "omega_workflow",
    owner: "gatekeeper",
    description: "Custom Omega item tool: marks verified PR ready or labels draft needs-human with changed test diff."
  }
];

const BUILTIN_TOOL_SEEDS: readonly ToolSeed[] = [
  {
    name: "omega_handoff",
    label: "omega_handoff",
    origin: "builtin",
    category: "omega_builtin",
    owner: "triage",
    description: "Omega built-in handoff tool (recipe 45): routes risky upgrades to Maintainer with requireApproval."
  },
  {
    name: "omega_llm_generate",
    label: "chatCompletionsModel",
    origin: "builtin",
    category: "omega_builtin",
    owner: "triage",
    description: "Omega built-in OpenAI-compatible Gemini model turn generator for Triage and Reporter."
  },
  {
    name: "omega_subagent_supervisor",
    label: "SubagentSupervisor",
    origin: "builtin",
    category: "omega_builtin",
    owner: "foreman",
    description: "Omega built-in CLI subagent supervisor & LocalSandbox (recipe 52) isolating headless Tirion runs."
  },
  {
    name: "omega_spend_ledger",
    label: "SpendBudgetLedger",
    origin: "builtin",
    category: "omega_builtin",
    owner: "foreman",
    description: "Omega built-in spend guardrail (recipe 09) enforcing per-item ($1) and nightly ($20) caps."
  },
  {
    name: "read_slice",
    label: "read_slice",
    origin: "builtin",
    category: "tirion_builtin",
    owner: "tirion",
    description: "Tirion native built-in tool: reads exact source file slices inside the target repository."
  },
  {
    name: "grep",
    label: "grep",
    origin: "builtin",
    category: "tirion_builtin",
    owner: "tirion",
    description: "Tirion native built-in tool: searches target source text with regex."
  },
  {
    name: "glob",
    label: "glob",
    origin: "builtin",
    category: "tirion_builtin",
    owner: "tirion",
    description: "Tirion native built-in tool: discovers target files by glob pattern."
  },
  {
    name: "shell",
    label: "shell",
    origin: "builtin",
    category: "tirion_builtin",
    owner: "tirion",
    description: "Tirion native built-in tool: runs sandboxed test, compiler and git inspection commands."
  },
  {
    name: "apply_patch",
    label: "apply_patch",
    origin: "builtin",
    category: "tirion_builtin",
    owner: "tirion",
    description: "Tirion native built-in tool: applies atomic search/replace edits in the worktree."
  },
  {
    name: "write_file",
    label: "write_file",
    origin: "builtin",
    category: "tirion_builtin",
    owner: "tirion",
    description: "Tirion native built-in tool: writes or replaces files in the worktree."
  },
  {
    name: "definition_search",
    label: "definition_search",
    origin: "builtin",
    category: "tirion_builtin",
    owner: "tirion",
    description: "Tirion native built-in semantic code-graph symbol definition lookup."
  },
  {
    name: "reference_search",
    label: "reference_search",
    origin: "builtin",
    category: "tirion_builtin",
    owner: "tirion",
    description: "Tirion native built-in semantic code-graph symbol reference lookup."
  },
  {
    name: "repo_map",
    label: "repo_map",
    origin: "builtin",
    category: "tirion_builtin",
    owner: "tirion",
    description: "Tirion native built-in semantic repository architecture mapper."
  },
  {
    name: "list_dir",
    label: "list_dir",
    origin: "builtin",
    category: "tirion_builtin",
    owner: "tirion",
    description: "Tirion native built-in directory entry inspector."
  }
];

const MCP_DESCRIPTIONS: Readonly<Record<string, string>> = {
  mcp__sonarqube__get_project_quality_gate_status:
    "Provided SonarQube MCP tool: reads quality gate conditions and status for the target PR.",
  mcp__sonarqube__search_sonar_issues_in_projects:
    "Provided SonarQube MCP tool: searches code smells, bugs and vulnerabilities on the target project.",
  mcp__sonarqube__show_rule:
    "Provided SonarQube MCP tool: inspects rule documentation and compliant fix examples.",
  mcp__sonarqube__get_component_measures:
    "Provided SonarQube MCP tool: reads coverage, duplication and complexity metrics.",
  mcp__sonarqube__get_file_coverage_details:
    "Provided SonarQube MCP tool: inspects line-by-line uncovered branches on changed files."
};

/** Discovers MCP tools provisioned for Tirion in config/tirion-settings.toml or tirion-home. */
export function discoverProvidedMcpTools(cwd: string, stateDir: string): ToolSeed[] {
  const candidates = [
    join(cwd, "config", "tirion-settings.toml"),
    join(stateDir, "tirion-home", "config", "user-settings.toml")
  ];
  const found = new Map<string, ToolSeed>();
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    let currentServer: string | undefined;
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      const header = /^\[mcp\.servers\.([\w-]+)\]$/.exec(line);
      if (header) {
        currentServer = header[1];
        continue;
      }
      if (line.startsWith("[") && line.endsWith("]")) {
        currentServer = undefined;
        continue;
      }
      if (currentServer && line.startsWith("enabled_tools")) {
        for (const match of line.matchAll(/"([^"]+)"/g)) {
          const shortName = match[1];
          if (!shortName) continue;
          const fullName = shortName.startsWith("mcp__") ? shortName : `mcp__${currentServer}__${shortName}`;
          found.set(fullName, {
            name: fullName,
            label: `${currentServer}:${shortName}`,
            origin: "provided",
            category: "mcp_provided",
            owner: "tirion",
            server: currentServer,
            description:
              MCP_DESCRIPTIONS[fullName] ?? `Provided ${currentServer} MCP tool (${shortName}) configured for Tirion.`
          });
        }
      }
      for (const allowMatch of line.matchAll(/MCP\((mcp__([\w-]+)__([\w-]+))\)/g)) {
        const fullName = allowMatch[1];
        const server = allowMatch[2];
        const shortName = allowMatch[3];
        if (!fullName || !server || !shortName || found.has(fullName)) continue;
        found.set(fullName, {
          name: fullName,
          label: `${server}:${shortName}`,
          origin: "provided",
          category: "mcp_provided",
          owner: "tirion",
          server,
          description: MCP_DESCRIPTIONS[fullName] ?? `Provided ${server} MCP tool (${shortName}) allowed in Tirion policy.`
        });
      }
    }
  }
  return [...found.values()];
}

interface CacheEntry<T> {
  mtimeMs: number;
  size: number;
  value: T;
}

const FILE_CACHE = new Map<string, CacheEntry<unknown>>();
const MAX_CACHE_ENTRIES = 256;

function readCachedFile<T>(file: string, parse: (raw: string, mtimeMs: number) => T): T | undefined {
  if (!existsSync(file)) return undefined;
  try {
    const st = statSync(file);
    const hit = FILE_CACHE.get(file);
    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {
      return hit.value as T;
    }
    const raw = readFileSync(file, "utf8");
    const value = parse(raw, st.mtimeMs);
    if (FILE_CACHE.size >= MAX_CACHE_ENTRIES) {
      const oldest = FILE_CACHE.keys().next().value;
      if (oldest !== undefined) FILE_CACHE.delete(oldest);
    }
    FILE_CACHE.set(file, { mtimeMs: st.mtimeMs, size: st.size, value });
    return value;
  } catch {
    return undefined;
  }
}

function readJson<T>(file: string): T | undefined {
  return readCachedFile<T | undefined>(file, (raw) => {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return undefined;
    }
  });
}

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

function safeReaddir(dir: string): string[] {
  if (!existsSync(dir)) return [];
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function oneLine(text: string, max = 180): string {
  const compact = text.replaceAll(/\s+/g, " ").trim();
  return compact.length > max ? `${compact.slice(0, max - 1)}…` : compact;
}

function classifyJobKind(mode: "ask" | "build", prompt: string): TirionLabourSession["jobKind"] {
  if (mode === "ask") return "triage-read";
  if (/SonarQube|quality gate|sonar/i.test(prompt)) return "sonar-fix";
  if (/GitHub Actions|CI pipeline|CI job|fix-ci/i.test(prompt)) return "ci-fix";
  return "code-fix";
}

function senderForJob(jobKind: TirionLabourSession["jobKind"]): WorkerId {
  if (jobKind === "triage-read") return "triage";
  if (jobKind === "ci-fix" || jobKind === "sonar-fix") return "gatekeeper";
  return "tester";
}

function extractPkgFromPromptOrBranch(prompt: string, branch: string | undefined, itemFromResult: string | undefined): string | undefined {
  if (itemFromResult) return itemFromResult;
  const pkgMatch = /Package:\s*(@?[\w./-]+)/i.exec(prompt);
  if (pkgMatch?.[1]) return pkgMatch[1];
  if (branch?.startsWith("nightshift/")) return branch.slice("nightshift/".length);
  return undefined;
}

function stepWorker(step: string | undefined): WorkerId {
  switch (step) {
    case "scout":
      return "scout";
    case "triage":
      return "triage";
    case "upgrade":
      return "upgrader";
    case "test":
      return "tester";
    case "fix":
    case "ci-fix":
    case "ci_fix":
    case "sonar-fix":
    case "sonar_fix":
      return "tirion";
    case "draft-pr":
    case "draft_pr":
    case "gate":
    case "publish":
      return "gatekeeper";
    case "report":
      return "reporter";
    default:
      return "foreman";
  }
}

interface ParsedResultFile {
  file: string;
  mtimeMs: number;
  sessionId?: string | undefined;
  itemGuess: string;
  model: string;
  outcome: string;
  toolCalls: number;
  denials: number;
  costUsd: number;
  finalText: string;
}

function readTirionResultFiles(stateDir: string, secrets: readonly string[]): ParsedResultFile[] {
  const dir = join(stateDir, "tirion-results");
  const names = safeReaddir(dir).filter((f) => f.endsWith(".json"));
  const out: ParsedResultFile[] = [];
  for (const name of names) {
    const full = join(dir, name);
    const parsed = readCachedFile<ParsedResultFile | undefined>(full, (raw, mtimeMs) => {
      try {
        const json = JSON.parse(raw) as {
          session_id?: string;
          effective_model?: string;
          outcome?: { status?: string };
          tools?: { calls?: number };
          permissions?: { denied?: number };
          usage?: { session?: { estimated_usd_micros?: number } };
          final_text?: string;
          error?: string;
        };
        const stem = name.replace(/-[0-9a-f]{8}-[0-9a-f-]{27}\.json$/i, "").replace(/-\d+\.json$/, "").replace(/\.json$/, "");
        return {
          file: name,
          mtimeMs,
          sessionId: json.session_id,
          itemGuess: stem,
          model: json.effective_model ?? FIXER_MODEL,
          outcome: json.outcome?.status ?? "completed",
          toolCalls: json.tools?.calls ?? 0,
          denials: json.permissions?.denied ?? 0,
          costUsd: (json.usage?.session?.estimated_usd_micros ?? 0) / 1_000_000,
          finalText: redact((json.final_text || json.error || "").trim(), secrets)
        };
      } catch {
        return undefined;
      }
    });
    if (parsed) out.push(parsed);
  }
  return out.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

interface ParsedSessionArtifacts {
  session: TirionLabourSession;
  messages: AgentMessage[];
  toolCalls: ToolCallEvent[];
  discoveredMcpTools: string[];
}

function unwrapTirionTool(
  rawTool: string,
  args: Record<string, unknown> | undefined
): { tool: string; innerArgs: Record<string, unknown> | undefined; origin: ToolOrigin; category: ToolCategory } {
  let tool = rawTool;
  let innerArgs = args;
  if (rawTool === "invoke_deferred_tool" && args && typeof args["name"] === "string" && args["name"]) {
    tool = args["name"];
    innerArgs = asRecord(args["arguments"]) ?? args;
  }
  if (tool.startsWith("mcp__")) {
    return { tool, innerArgs, origin: "provided", category: "mcp_provided" };
  }
  return { tool, innerArgs, origin: "builtin", category: "tirion_builtin" };
}

function summarizeToolTarget(tool: string, args: Record<string, unknown> | undefined, pres: Record<string, unknown> | undefined): string {
  const subj = asRecord(pres?.["primary_subject"]);
  if (typeof subj?.["value"] === "string" && subj["value"].trim()) {
    return oneLine(subj["value"], 120);
  }
  if (!args) return tool;
  for (const key of ["command", "path", "pattern", "query", "name", "url"]) {
    if (typeof args[key] === "string" && (args[key] as string).trim()) {
      return oneLine(args[key] as string, 120);
    }
  }
  if (Array.isArray(args["requests"])) {
    const paths = (args["requests"] as unknown[])
      .map((r) => asRecord(r)?.["path"])
      .filter((p): p is string => typeof p === "string");
    if (paths.length > 0) return oneLine(paths.join(", "), 120);
  }
  return oneLine(JSON.stringify(args), 100);
}

function parseTirionHomeSession(
  sessDir: string,
  resultBySession: ReadonlyMap<string, ParsedResultFile>,
  secrets: readonly string[],
  isNightAlive: boolean
): ParsedSessionArtifacts | undefined {
  const metaFile = join(sessDir, "metadata.json");
  const eventsFile = join(sessDir, "events.jsonl");
  const meta = readJson<{
    session_id?: string;
    started_at_ms?: number;
    last_activity_at_ms?: number;
    ended_at_ms?: number | null;
    branch?: string;
    model?: string;
    mode?: string;
    status?: string;
    first_user_task?: string;
    cost?: { estimated_usd_micros?: number };
    metrics?: { tool_calls?: number; tool_denials?: number };
  }>(metaFile);

  const sessionId = meta?.session_id ?? basename(sessDir);
  if (!sessionId.startsWith("sess_")) return undefined;

  const matchedResult = resultBySession.get(sessionId);
  const mode: "ask" | "build" = meta?.mode === "build" ? "build" : "ask";
  const startedMs = meta?.started_at_ms ?? Date.now();
  const endedMs = typeof meta?.ended_at_ms === "number" ? meta.ended_at_ms : undefined;
  const lastMs = endedMs ?? meta?.last_activity_at_ms ?? startedMs;
  const rawPrompt = redact((meta?.first_user_task ?? "").trim(), secrets);
  const jobKind = classifyJobKind(mode, rawPrompt);
  const requester = senderForJob(jobKind);
  const itemPkg = extractPkgFromPromptOrBranch(rawPrompt, meta?.branch, matchedResult?.itemGuess);

  const parsedEvents = readCachedFile<{
    promptText: string;
    thoughts: { at: string; text: string }[];
    finalReply: string;
    finalAt?: string | undefined;
    toolCalls: ToolCallEvent[];
    denials: number;
    mcpServers: string[];
  }>(eventsFile, (raw) => {
    let promptText = "";
    const thoughts: { at: string; text: string }[] = [];
    let finalReply = "";
    let finalAt: string | undefined;
    let denials = 0;
    const mcpServers: string[] = [];
    const callsById = new Map<string, ToolCallEvent>();
    const callOrder: ToolCallEvent[] = [];

    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      let ev: { ts_unix_ms?: number; kind?: string; summary?: string | null; payload?: Record<string, unknown> };
      try {
        ev = JSON.parse(line) as typeof ev;
      } catch {
        continue;
      }
      const at = typeof ev.ts_unix_ms === "number" ? new Date(ev.ts_unix_ms).toISOString() : new Date(startedMs).toISOString();
      const payload = ev.payload ?? {};

      if (ev.kind === "user_message" && !promptText) {
        promptText = typeof ev.summary === "string" ? ev.summary : "";
      } else if (ev.kind === "mcp_catalog_changed") {
        const servers = asRecord(payload["servers"]);
        if (servers) mcpServers.push(...Object.keys(servers));
      } else if (ev.kind === "reasoning") {
        const inner = asRecord(payload["payload"]);
        const summaries = Array.isArray(inner?.["summary"]) ? (inner["summary"] as unknown[]) : [];
        const joined = summaries.filter((s): s is string => typeof s === "string" && s.trim().length > 0).join("\n").trim();
        if (joined) thoughts.push({ at, text: joined });
      } else if (ev.kind === "tool_call") {
        const callId = typeof payload["call_id"] === "string" ? payload["call_id"] : `${sessionId}-${callOrder.length}`;
        if (callsById.has(callId)) continue;
        const rawTool = typeof payload["tool"] === "string" ? payload["tool"] : String(ev.summary ?? "tool");
        const args = asRecord(payload["arguments"]);
        const pres = asRecord(payload["presentation"]);
        const unwrapped = unwrapTirionTool(rawTool, args);
        const action = typeof pres?.["action"] === "string" ? pres["action"] : unwrapped.origin === "provided" ? "mcp" : "run";
        const target = summarizeToolTarget(unwrapped.tool, unwrapped.innerArgs, pres);
        const entry: ToolCallEvent = {
          id: callId,
          at,
          worker: "tirion",
          tool: unwrapped.tool,
          origin: unwrapped.origin,
          category: unwrapped.category,
          action,
          target,
          status: endedMs === undefined && isNightAlive ? "running" : "ok",
          itemPkg,
          sessionId,
          detail: unwrapped.innerArgs ? JSON.stringify(unwrapped.innerArgs, null, 2).slice(0, 1200) : undefined
        };
        callsById.set(callId, entry);
        callOrder.push(entry);
      } else if (ev.kind === "tool_completed") {
        const callId = typeof payload["call_id"] === "string" ? payload["call_id"] : "";
        const existing = callsById.get(callId);
        if (existing) {
          const st = payload["status"];
          existing.status = st === "error" || st === "failed" ? "error" : st === "denied" ? "denied" : "ok";
          if (typeof payload["duration_ms"] === "number") existing.durationMs = payload["duration_ms"];
        }
      } else if (ev.kind === "tool_result") {
        const outObj = asRecord(payload["output"]);
        const callId = typeof outObj?.["call_id"] === "string" ? outObj["call_id"] : "";
        const existing = callsById.get(callId);
        if (existing && typeof outObj?.["output"] === "string" && outObj["output"].trim()) {
          const preview = outObj["output"].slice(0, 700);
          existing.detail = existing.detail ? `${existing.detail}\n\n--- result ---\n${preview}` : preview;
        }
      } else if (ev.kind === "approval_decided" || ev.kind === "approval_requested") {
        const decision = payload["decision"];
        if (ev.kind === "approval_requested" || decision === "deny" || decision === "denied") {
          denials += 1;
          const perm = asRecord(payload["permission"]);
          const deniedTarget =
            typeof payload["target"] === "string"
              ? payload["target"]
              : typeof perm?.["target"] === "string"
                ? perm["target"]
                : "restricted operation";
          const lastCall = callOrder.at(-1);
          if (lastCall && lastCall.status !== "denied") {
            lastCall.status = "denied";
          } else {
            callOrder.push({
              id: `${sessionId}-deny-${denials}`,
              at,
              worker: "tirion",
              tool: typeof payload["capability"] === "string" ? payload["capability"] : "shell",
              origin: "builtin",
              category: "tirion_builtin",
              action: "policy",
              target: oneLine(deniedTarget, 120),
              status: "denied",
              itemPkg,
              sessionId,
              detail: typeof payload["reason"] === "string" ? payload["reason"] : "Refused by unattended night-shift policy"
            });
          }
        }
      } else if (ev.kind === "assistant_completed") {
        if (typeof payload["text"] === "string" && payload["text"].trim()) {
          finalReply = payload["text"].trim();
          finalAt = at;
        }
      }
    }

    return { promptText, thoughts, finalReply, finalAt, toolCalls: callOrder, denials, mcpServers };
  });

  const cleanPrompt = rawPrompt || redact(parsedEvents?.promptText ?? "", secrets);
  const cleanReply = matchedResult?.finalText || redact(parsedEvents?.finalReply ?? "", secrets);
  const rawTools = (parsedEvents?.toolCalls ?? []).map((tc) => ({
    ...tc,
    target: redact(tc.target, secrets),
    ...(tc.detail ? { detail: redact(tc.detail, secrets) } : {})
  }));

  const rawStatus = meta?.status ?? matchedResult?.outcome ?? "completed";
  const status: TirionLabourSession["status"] =
    endedMs === undefined && isNightAlive
      ? "running"
      : rawStatus === "completed" || rawStatus === "succeeded"
        ? "completed"
        : rawStatus === "cancelled"
          ? "cancelled"
          : "failed";

  const costUsd = matchedResult?.costUsd ?? (meta?.cost?.estimated_usd_micros ?? 0) / 1_000_000;
  const providedToolCalls = rawTools.filter((t) => t.origin === "provided").length;
  const builtinToolCalls = rawTools.filter((t) => t.origin === "builtin").length;
  const totalCalls = rawTools.length || matchedResult?.toolCalls || meta?.metrics?.tool_calls || 0;
  const denials = Math.max(parsedEvents?.denials ?? 0, matchedResult?.denials ?? 0, meta?.metrics?.tool_denials ?? 0);
  const latestThoughtRaw = parsedEvents?.thoughts.at(-1)?.text;
  const latestThought = latestThoughtRaw ? redact(latestThoughtRaw, secrets) : undefined;

  const messages: AgentMessage[] = [];
  const startedIso = new Date(startedMs).toISOString();
  if (cleanPrompt) {
    messages.push({
      id: `${sessionId}-prompt`,
      at: startedIso,
      from: requester,
      to: "tirion",
      channel: "prompt",
      itemPkg,
      summary:
        jobKind === "triage-read"
          ? `Inspect ${itemPkg ?? "dependency"} reachability in ask mode (read-only)`
          : `Repair ${itemPkg ?? "worktree"} (${jobKind}) in sandboxed build mode`,
      body: cleanPrompt.slice(0, 2400),
      meta: { model: meta?.model ?? FIXER_MODEL, status }
    });
  }
  for (const [idx, thought] of (parsedEvents?.thoughts ?? []).slice(-3).entries()) {
    const cleanThought = redact(thought.text, secrets);
    messages.push({
      id: `${sessionId}-thought-${idx}`,
      at: thought.at,
      from: "tirion",
      to: "tirion",
      channel: "thinking",
      itemPkg,
      summary: oneLine(cleanThought.replaceAll(/\*\*/g, ""), 150),
      body: cleanThought.slice(0, 2000),
      meta: { model: meta?.model ?? FIXER_MODEL }
    });
  }
  if (cleanReply) {
    const endIso = parsedEvents?.finalAt ?? (endedMs ? new Date(endedMs).toISOString() : new Date(lastMs).toISOString());
    messages.push({
      id: `${sessionId}-reply`,
      at: endIso,
      from: "tirion",
      to: requester,
      channel: "verdict",
      itemPkg,
      summary: oneLine(cleanReply, 160),
      body: cleanReply.slice(0, 2400),
      meta: {
        model: meta?.model ?? FIXER_MODEL,
        costUsd,
        durationMs: Math.max(0, lastMs - startedMs),
        status
      }
    });
  }

  return {
    session: {
      sessionId,
      mode,
      jobKind,
      status,
      model: meta?.model ?? matchedResult?.model ?? FIXER_MODEL,
      branch: meta?.branch,
      itemPkg,
      startedAt: startedIso,
      endedAt: endedMs ? new Date(endedMs).toISOString() : undefined,
      durationMs: Math.max(0, lastMs - startedMs),
      costUsd,
      toolCalls: totalCalls,
      providedToolCalls,
      builtinToolCalls: builtinToolCalls || (providedToolCalls === 0 ? totalCalls : 0),
      denials,
      promptExcerpt: oneLine(cleanPrompt || "(headless task prompt)", 160),
      latestThought: latestThought ? oneLine(latestThought.replaceAll(/\*\*/g, ""), 180) : undefined,
      verdictExcerpt: oneLine(cleanReply || (status === "running" ? "Working in sandbox..." : `Session ${status}`), 180)
    },
    messages,
    toolCalls: rawTools,
    discoveredMcpTools: parsedEvents?.mcpServers ?? []
  };
}

function collectTirionArtifacts(stateDir: string, secrets: readonly string[], isNightAlive: boolean) {
  const results = readTirionResultFiles(stateDir, secrets);
  const resultBySession = new Map<string, ParsedResultFile>();
  for (const r of results) {
    if (r.sessionId) resultBySession.set(r.sessionId, r);
  }

  const sessions: TirionLabourSession[] = [];
  const messages: AgentMessage[] = [];
  const toolCalls: ToolCallEvent[] = [];
  const seenSessions = new Set<string>();

  const workspacesDir = join(stateDir, "tirion-home", "workspaces");
  for (const ws of safeReaddir(workspacesDir)) {
    const sessRoot = join(workspacesDir, ws, "state", "sessions");
    for (const sName of safeReaddir(sessRoot).filter((n) => n.startsWith("sess_"))) {
      const parsed = parseTirionHomeSession(join(sessRoot, sName), resultBySession, secrets, isNightAlive);
      if (!parsed) continue;
      seenSessions.add(parsed.session.sessionId);
      sessions.push(parsed.session);
      messages.push(...parsed.messages);
      toolCalls.push(...parsed.toolCalls);
    }
  }

  // Fallback for result files without a tirion-home session directory (e.g. lightweight fixtures)
  for (const r of results) {
    if (r.sessionId && seenSessions.has(r.sessionId)) continue;
    const sid = r.sessionId ?? r.file.replace(/\.json$/, "");
    const startedIso = new Date(r.mtimeMs).toISOString();
    const isVerdict = /VERDICT:\s*(?:reachable|not_reachable)/i.test(r.finalText);
    const jobKind: TirionLabourSession["jobKind"] = isVerdict ? "triage-read" : "code-fix";
    const requester = senderForJob(jobKind);
    const status: TirionLabourSession["status"] =
      r.outcome === "completed" || r.outcome === "succeeded" ? "completed" : "failed";
    sessions.push({
      sessionId: sid,
      mode: isVerdict ? "ask" : "build",
      jobKind,
      status,
      model: r.model,
      itemPkg: r.itemGuess,
      startedAt: startedIso,
      endedAt: startedIso,
      durationMs: 0,
      costUsd: r.costUsd,
      toolCalls: r.toolCalls,
      providedToolCalls: 0,
      builtinToolCalls: r.toolCalls,
      denials: r.denials,
      promptExcerpt: `${jobKind === "triage-read" ? "Inspect reachability" : "Fix test regressions"} for ${r.itemGuess}`,
      verdictExcerpt: oneLine(r.finalText || `Session ${r.outcome}`, 180)
    });
    if (r.finalText) {
      messages.push({
        id: `${sid}-result`,
        at: startedIso,
        from: "tirion",
        to: requester,
        channel: "verdict",
        itemPkg: r.itemGuess,
        summary: oneLine(r.finalText, 160),
        body: r.finalText.slice(0, 2400),
        meta: { model: r.model, costUsd: r.costUsd, status }
      });
    }
    if (r.toolCalls > 0) {
      toolCalls.push({
        id: `${sid}-tools-summary`,
        at: startedIso,
        worker: "tirion",
        tool: isVerdict ? "read_slice" : "apply_patch",
        origin: "builtin",
        category: "tirion_builtin",
        action: isVerdict ? "read" : "edit",
        target: `${r.itemGuess} (${r.toolCalls} Tirion tool calls)`,
        status: r.denials > 0 ? "denied" : "ok",
        itemPkg: r.itemGuess,
        sessionId: sid,
        detail: r.finalText.slice(0, 1000)
      });
    }
  }

  for (const s of sessions) {
    toolCalls.push({
      id: `sup-${s.sessionId}`,
      at: s.startedAt,
      worker: "foreman",
      tool: "omega_subagent_supervisor",
      origin: "builtin",
      category: "omega_builtin",
      action: "supervise",
      target: `tirion --mode ${s.mode} (${s.itemPkg ?? s.sessionId.slice(0, 12)})`,
      status: s.status === "running" ? "running" : s.status === "completed" ? "ok" : "error",
      durationMs: s.durationMs,
      itemPkg: s.itemPkg,
      sessionId: s.sessionId
    });
  }

  sessions.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  return { sessions, messages, toolCalls };
}

interface RawTraceEvent {
  id?: string;
  traceId?: string;
  runId?: string;
  kind?: string;
  timestamp?: string;
  at?: string;
  data?: Record<string, unknown>;
}

function readOmegaTraceEvents(stateDir: string): RawTraceEvent[] {
  const file = join(stateDir, "omega-traces.json");
  return (
    readCachedFile<RawTraceEvent[]>(file, (raw) => {
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) return parsed as RawTraceEvent[];
        const rec = asRecord(parsed);
        if (Array.isArray(rec?.["events"])) return rec["events"] as RawTraceEvent[];
      } catch {
        // Fallback if read mid-append: parse line-by-line JSON objects
      }
      const recovered: RawTraceEvent[] = [];
      for (const line of raw.split("\n")) {
        const trimmed = line.trim().replace(/,$/, "");
        if (!trimmed.startsWith("{")) continue;
        try {
          recovered.push(JSON.parse(trimmed) as RawTraceEvent);
        } catch {
          // ignore partial line
        }
      }
      return recovered;
    }) ?? []
  );
}

function agentWorkerFromId(rawId: unknown): WorkerId {
  const id = String(rawId ?? "").toLowerCase();
  if (id.includes("triage")) return "triage";
  if (id.includes("maintainer")) return "maintainer";
  if (id.includes("reporter")) return "reporter";
  return "foreman";
}

function parseOmegaTraceArtifacts(stateDir: string, secrets: readonly string[], isNightAlive: boolean) {
  const events = readOmegaTraceEvents(stateDir);
  const messages: AgentMessage[] = [];
  const toolCalls: ToolCallEvent[] = [];
  const runAgentByRunId = new Map<string, WorkerId>();
  const openTools = new Map<string, ToolCallEvent>();
  const openModels = new Map<string, { at: string; worker: WorkerId; model: string; turn: number }>();

  for (const [idx, ev] of events.entries()) {
    const at = String(ev.timestamp ?? ev.at ?? "");
    const data = ev.data ?? {};
    const runId = String(ev.runId ?? ev.traceId ?? `run_${idx}`);

    if (ev.kind === "run.started") {
      const worker = agentWorkerFromId(data["agentId"] ?? data["agentName"]);
      runAgentByRunId.set(runId, worker);
    } else if (ev.kind === "tool.started") {
      const rawName = String(data["name"] ?? "tool");
      const normName = rawName.replaceAll("-", "_");
      const callId = String(data["callId"] ?? ev.id ?? `omega_tool_${idx}`);
      const isHandoff = normName === "omega_handoff";
      const worker = isHandoff ? "triage" : stepWorker(normName);
      const entry: ToolCallEvent = {
        id: callId,
        at,
        worker,
        tool: normName,
        origin: isHandoff ? "builtin" : "provided",
        category: isHandoff ? "omega_builtin" : "omega_workflow",
        action: isHandoff ? "handoff" : "workflow",
        target: String(data["nodeId"] ?? rawName),
        status: isNightAlive ? "running" : "ok"
      };
      openTools.set(callId, entry);
      toolCalls.push(entry);
    } else if (ev.kind === "tool.finished") {
      const callId = String(data["callId"] ?? "");
      const existing = openTools.get(callId);
      if (existing) {
        existing.status = data["ok"] === false ? "error" : "ok";
        if (typeof data["durationMs"] === "number") existing.durationMs = data["durationMs"];
        openTools.delete(callId);
      }
    } else if (ev.kind === "model.requested") {
      const worker = runAgentByRunId.get(runId) ?? "triage";
      const model = String(data["requestModel"] ?? data["model"] ?? AGENT_MODEL);
      const turn = typeof data["turn"] === "number" ? data["turn"] : 0;
      openModels.set(`${runId}:${turn}`, { at, worker, model, turn });
    } else if (ev.kind === "model.responded") {
      const turn = typeof data["turn"] === "number" ? data["turn"] : 0;
      const key = `${runId}:${turn}`;
      const req = openModels.get(key);
      const worker = req?.worker ?? runAgentByRunId.get(runId) ?? "triage";
      const model = String(data["responseModel"] ?? req?.model ?? AGENT_MODEL);
      const usage = asRecord(data["usage"]);
      const inTok = typeof usage?.["inputTokens"] === "number" ? usage["inputTokens"] : 0;
      const outTok = typeof usage?.["outputTokens"] === "number" ? usage["outputTokens"] : 0;
      const totalTok = typeof usage?.["totalTokens"] === "number" ? usage["totalTokens"] : inTok + outTok;
      const dur =
        req?.at && at ? Math.max(0, Date.parse(at) - Date.parse(req.at)) : undefined;
      const hasHandoff = data["hasHandoff"] === true;
      const truncated = data["outputTruncated"] === true;

      toolCalls.push({
        id: String(ev.id ?? `llm_${runId}_${turn}`),
        at: req?.at || at,
        worker,
        tool: "omega_llm_generate",
        origin: "builtin",
        category: "omega_builtin",
        action: "llm",
        target: `${model} turn #${turn + 1} (${totalTok} tokens)`,
        status: "ok",
        durationMs: dur
      });

      messages.push({
        id: `msg_llm_${ev.id ?? idx}`,
        at,
        from: worker,
        to: hasHandoff ? "maintainer" : "foreman",
        channel: hasHandoff ? "handoff" : "model",
        summary: hasHandoff
          ? `${worker} invoked omega_handoff to Maintainer via ${model}`
          : `${worker} completed ${model} turn #${turn + 1} (${inTok} in / ${outTok} out tokens${truncated ? ", retrying limit" : ""})`,
        meta: { model, tokens: totalTok, durationMs: dur, status: truncated ? "truncated" : "ok" }
      });
    } else if (ev.kind === "agent.message.sent" || ev.kind === "agent.task.delegated") {
      const from = agentWorkerFromId(data["fromAgentId"] ?? data["sender"]);
      const to = agentWorkerFromId(data["toAgentId"] ?? data["recipient"] ?? "maintainer");
      const text = redact(String(data["summary"] ?? data["reason"] ?? ev.kind), secrets);
      messages.push({
        id: String(ev.id ?? `a2a_${idx}`),
        at,
        from,
        to,
        channel: "handoff",
        summary: oneLine(text, 160),
        body: text
      });
    }
  }

  return { messages, toolCalls, totalTraceEvents: events.length };
}

function toIso(ts: string | undefined, fallbackIso: string): string {
  if (!ts) return fallbackIso;
  const ms = Date.parse(ts);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : fallbackIso;
}

function timeMs(ts: string | undefined): number {
  if (!ts) return 0;
  const ms = Date.parse(ts);
  return Number.isFinite(ms) ? ms : 0;
}

function readActiveCommands(stateDir: string, alive: (pid: number) => boolean): { pid: number; command: string }[] {
  const dir = join(stateDir, "children");
  const active: { pid: number; command: string }[] = [];
  for (const name of safeReaddir(dir)) {
    const pid = Number(name);
    if (!Number.isInteger(pid) || pid <= 1 || !alive(pid)) continue;
    try {
      const command = readFileSync(join(dir, name), "utf8").trim() || "command";
      active.push({ pid, command });
    } catch {
      // child finished while reading
    }
  }
  return active;
}

interface ParkedHandoffNote {
  file: string;
  pkg: string;
  at: string;
  handoff: string;
}

function readParkedHandoffs(stateDir: string, secrets: readonly string[]): ParkedHandoffNote[] {
  const dir = join(stateDir, "triage");
  const names = safeReaddir(dir).filter((f) => f.startsWith("parked-") && f.endsWith(".json"));
  const notes: ParkedHandoffNote[] = [];
  for (const name of names) {
    const full = join(dir, name);
    const data = readJson<{ handoff?: string }>(full);
    if (!data?.handoff) continue;
    let mtime = Date.now();
    try {
      mtime = statSync(full).mtimeMs;
    } catch {
      // keep fallback
    }
    const pkg = name.slice("parked-".length, -".json".length);
    notes.push({
      file: name,
      pkg,
      at: new Date(mtime).toISOString(),
      handoff: redact(data.handoff, secrets)
    });
  }
  return notes;
}

function deriveLogArtifacts(
  events: readonly LogEvent[],
  hasOmegaWorkflowToolSpans: boolean,
  handoffNotes: readonly ParkedHandoffNote[],
  spendEntries: readonly SpendEntry[],
  fallbackIso: string
): { messages: AgentMessage[]; fallbackTools: ToolCallEvent[]; riskyHandoffs: number } {
  const messages: AgentMessage[] = [];
  const fallbackTools: ToolCallEvent[] = [];
  let riskyHandoffs = handoffNotes.length;
  const seenHandoffText = new Set<string>();

  for (const [idx, ev] of events.entries()) {
    const at = toIso(ev.at, fallbackIso);
    const pkg = ev.item?.pkg;

    if (ev.kind === "START" && ev.message === "new night") {
      messages.push({
        id: `log-start-${idx}`,
        at,
        from: "foreman",
        to: "scout",
        channel: "workflow",
        summary: "New night shift opened: harvest vulnerable and outdated packages"
      });
      if (!hasOmegaWorkflowToolSpans) {
        fallbackTools.push(
          {
            id: `fb-scout-${idx}`,
            at,
            worker: "scout",
            tool: "scout",
            origin: "provided",
            category: "omega_workflow",
            action: "workflow",
            target: "npm/pnpm audit + outdated + ls",
            status: "ok"
          },
          {
            id: `fb-drain-${idx}`,
            at,
            worker: "foreman",
            tool: "drain",
            origin: "provided",
            category: "omega_workflow",
            action: "workflow",
            target: "queue drain supervisor",
            status: "ok"
          }
        );
      }
    } else if (ev.kind === "RESUME") {
      messages.push({
        id: `log-resume-${idx}`,
        at,
        from: "foreman",
        to: "foreman",
        channel: "workflow",
        summary: `Crash recovery: ${ev.message}`,
        body: ev.message
      });
    } else if (ev.kind === "START" && ev.message === "triage" && pkg) {
      messages.push({
        id: `log-triage-req-${idx}`,
        at,
        from: "foreman",
        to: "triage",
        channel: "workflow",
        itemPkg: pkg,
        summary: `Dispatch item ${ev.item?.index}/${ev.item?.total}: triage ${pkg} (${ev.item?.from} -> ${ev.item?.to})`
      });
    } else if (ev.kind === "STEP" && ev.step === "triage") {
      messages.push({
        id: `log-triage-out-${idx}`,
        at,
        from: "triage",
        to: "upgrader",
        channel: "verdict",
        itemPkg: pkg,
        summary: oneLine(ev.message, 160),
        body: ev.message
      });
    } else if (ev.kind === "STEP" && ev.step === "upgrade") {
      messages.push({
        id: `log-upgrade-${idx}`,
        at,
        from: "upgrader",
        to: "tester",
        channel: "workflow",
        itemPkg: pkg,
        summary: `Planted worktree branch: ${ev.message}`
      });
      if (!hasOmegaWorkflowToolSpans) {
        fallbackTools.push({
          id: `fb-upgrade-${idx}`,
          at,
          worker: "upgrader",
          tool: "upgrade",
          origin: "provided",
          category: "omega_workflow",
          action: "workflow",
          target: `${pkg ?? "item"} (${ev.message})`,
          status: "ok",
          itemPkg: pkg
        });
      }
    } else if (ev.kind === "STEP" && ev.step === "test") {
      const passed = ev.message.startsWith("PASS");
      messages.push({
        id: `log-test-${idx}`,
        at,
        from: "tester",
        to: passed ? "gatekeeper" : "tirion",
        channel: "workflow",
        itemPkg: pkg,
        summary: `Baseline test bench: ${ev.message}`
      });
      if (!hasOmegaWorkflowToolSpans) {
        fallbackTools.push({
          id: `fb-test-${idx}`,
          at,
          worker: "tester",
          tool: "test",
          origin: "provided",
          category: "omega_workflow",
          action: "workflow",
          target: `${pkg ?? "item"}: ${oneLine(ev.message, 90)}`,
          status: passed ? "ok" : "error",
          itemPkg: pkg
        });
      }
    } else if (ev.kind === "STEP" && (ev.step === "fix" || ev.step === "ci-fix" || ev.step === "sonar-fix")) {
      const toolName = ev.step.replace("-", "_");
      messages.push({
        id: `log-fix-${idx}`,
        at,
        from: "tirion",
        to: ev.step === "fix" ? "tester" : "gatekeeper",
        channel: "verdict",
        itemPkg: pkg,
        summary: `${ev.step}: ${ev.message}`
      });
      if (!hasOmegaWorkflowToolSpans) {
        fallbackTools.push({
          id: `fb-${toolName}-${idx}`,
          at,
          worker: "tirion",
          tool: toolName,
          origin: "provided",
          category: "omega_workflow",
          action: "workflow",
          target: `${pkg ?? "item"}: ${oneLine(ev.message, 90)}`,
          status: ev.message.startsWith("no fix") ? "error" : "ok",
          itemPkg: pkg
        });
      }
    } else if (ev.kind === "STEP" && ev.step === "draft-pr") {
      messages.push({
        id: `log-pr-${idx}`,
        at,
        from: "gatekeeper",
        to: "gatekeeper",
        channel: "gate",
        itemPkg: pkg,
        summary: `Opened draft pull request: ${ev.message}`
      });
      if (!hasOmegaWorkflowToolSpans) {
        fallbackTools.push({
          id: `fb-draft-pr-${idx}`,
          at,
          worker: "gatekeeper",
          tool: "draft_pr",
          origin: "provided",
          category: "omega_workflow",
          action: "workflow",
          target: `${pkg ?? "item"}: ${ev.message}`,
          status: "ok",
          itemPkg: pkg
        });
      }
    } else if (ev.kind === "STEP" && ev.step === "gate") {
      const failedCi = ev.message.includes("CI failure");
      const failedSonar = ev.message.includes("SonarQube ERROR");
      const nextTo: WorkerId = failedCi || failedSonar ? "tirion" : "gatekeeper";
      messages.push({
        id: `log-gate-${idx}`,
        at,
        from: "gatekeeper",
        to: nextTo,
        channel: "gate",
        itemPkg: pkg,
        summary: oneLine(ev.message, 160),
        body: ev.message
      });
      if (!hasOmegaWorkflowToolSpans && !ev.message.startsWith("waiting")) {
        fallbackTools.push({
          id: `fb-gate-${idx}`,
          at,
          worker: "gatekeeper",
          tool: "gate",
          origin: "provided",
          category: "omega_workflow",
          action: "workflow",
          target: `${pkg ?? "item"}: ${oneLine(ev.message, 90)}`,
          status: failedCi || failedSonar ? "error" : "ok",
          itemPkg: pkg
        });
      }
    } else if (ev.kind === "STEP" && ev.step === "item") {
      messages.push({
        id: `log-publish-${idx}`,
        at,
        from: "gatekeeper",
        to: "foreman",
        channel: "gate",
        itemPkg: pkg,
        summary: oneLine(ev.message, 160),
        body: ev.message
      });
      if (!hasOmegaWorkflowToolSpans) {
        fallbackTools.push({
          id: `fb-publish-${idx}`,
          at,
          worker: "gatekeeper",
          tool: "publish",
          origin: "provided",
          category: "omega_workflow",
          action: "workflow",
          target: `${pkg ?? "item"}: ${oneLine(ev.message, 90)}`,
          status: "ok",
          itemPkg: pkg
        });
      }
    } else if (ev.kind === "PARK") {
      const isHandoff = /Triage handed it to a person|needs a person/i.test(ev.message);
      if (isHandoff) {
        seenHandoffText.add(ev.message);
        if (handoffNotes.length === 0) riskyHandoffs += 1;
        messages.push({
          id: `log-handoff-${idx}`,
          at,
          from: "triage",
          to: "maintainer",
          channel: "handoff",
          itemPkg: pkg,
          summary: oneLine(ev.message, 160),
          body: ev.message
        });
        fallbackTools.push({
          id: `fb-handoff-${idx}`,
          at,
          worker: "triage",
          tool: "omega_handoff",
          origin: "builtin",
          category: "omega_builtin",
          action: "handoff",
          target: oneLine(ev.message, 100),
          status: "ok",
          itemPkg: pkg
        });
      } else {
        messages.push({
          id: `log-park-${idx}`,
          at,
          from: stepWorker(ev.step),
          to: "foreman",
          channel: "workflow",
          itemPkg: pkg,
          summary: oneLine(ev.message, 160),
          body: ev.message
        });
      }
    } else if (ev.kind === "END" && !ev.item) {
      messages.push({
        id: `log-night-end-${idx}`,
        at,
        from: "foreman",
        to: "reporter",
        channel: "workflow",
        summary: `Shift complete: ${ev.message}`
      });
      if (!hasOmegaWorkflowToolSpans) {
        fallbackTools.push({
          id: `fb-report-${idx}`,
          at,
          worker: "reporter",
          tool: "report",
          origin: "provided",
          category: "omega_workflow",
          action: "workflow",
          target: ev.message,
          status: "ok"
        });
      }
    }
  }

  for (const note of handoffNotes) {
    if ([...seenHandoffText].some((t) => t.includes(note.handoff.slice(0, 32)))) continue;
    messages.push({
      id: `parked-note-${note.file}`,
      at: note.at,
      from: "triage",
      to: "maintainer",
      channel: "handoff",
      itemPkg: note.pkg,
      summary: `Approval required (${note.pkg}): ${oneLine(note.handoff, 140)}`,
      body: note.handoff
    });
    fallbackTools.push({
      id: `fb-handoff-note-${note.file}`,
      at: note.at,
      worker: "triage",
      tool: "omega_handoff",
      origin: "builtin",
      category: "omega_builtin",
      action: "handoff",
      target: `${note.pkg}: ${oneLine(note.handoff, 90)}`,
      status: "ok",
      itemPkg: note.pkg
    });
  }

  for (const [idx, entry] of spendEntries.entries()) {
    fallbackTools.push({
      id: `ledger-${idx}-${entry.itemId}`,
      at: toIso(entry.at, fallbackIso),
      worker: "foreman",
      tool: "omega_spend_ledger",
      origin: "builtin",
      category: "omega_builtin",
      action: "budget",
      target: `${entry.itemId} · ${entry.source} $${entry.usd.toFixed(3)}`,
      status: "ok",
      itemPkg: entry.itemId
    });
  }

  return { messages, fallbackTools, riskyHandoffs };
}

function buildToolInventory(cwd: string, stateDir: string, toolCalls: readonly ToolCallEvent[]): ToolInventoryItem[] {
  const mcpSeeds = discoverProvidedMcpTools(cwd, stateDir);
  const map = new Map<string, ToolInventoryItem>();

  const seedAll = [...PROVIDED_OMEGA_TOOLS, ...mcpSeeds, ...BUILTIN_TOOL_SEEDS];
  for (const seed of seedAll) {
    map.set(seed.name, {
      name: seed.name,
      label: seed.label,
      origin: seed.origin,
      category: seed.category,
      owner: seed.owner,
      server: seed.server,
      description: seed.description,
      used: false,
      calls: 0,
      successes: 0,
      errors: 0,
      denials: 0,
      totalDurationMs: 0,
      avgDurationMs: 0
    });
  }

  for (const call of toolCalls) {
    let item = map.get(call.tool);
    if (!item) {
      const isMcp = call.tool.startsWith("mcp__");
      const parts = isMcp ? call.tool.split("__") : [];
      const server = parts[1];
      const short = parts.slice(2).join("__") || call.tool;
      item = {
        name: call.tool,
        label: isMcp && server ? `${server}:${short}` : call.tool,
        origin: call.origin,
        category: call.category,
        owner: call.worker,
        server,
        description: isMcp
          ? `Provided ${server ?? "MCP"} tool invoked during headless session.`
          : `Native ${call.worker} built-in tool invoked autonomously during execution.`,
        used: false,
        calls: 0,
        successes: 0,
        errors: 0,
        denials: 0,
        totalDurationMs: 0,
        avgDurationMs: 0
      };
      map.set(call.tool, item);
    }
    item.used = true;
    item.calls += 1;
    if (call.status === "denied") item.denials += 1;
    else if (call.status === "error") item.errors += 1;
    else item.successes += 1;
    if (typeof call.durationMs === "number" && Number.isFinite(call.durationMs)) {
      item.totalDurationMs += call.durationMs;
    }
    if (!item.lastUsedAt || timeMs(call.at) >= timeMs(item.lastUsedAt)) {
      item.lastUsedAt = call.at;
      item.lastTarget = call.target;
    }
  }

  for (const item of map.values()) {
    item.avgDurationMs = item.calls > 0 ? Math.round(item.totalDurationMs / item.calls) : 0;
  }

  return [...map.values()].sort((a, b) => {
    if (a.origin !== b.origin) return a.origin === "provided" ? -1 : 1;
    if (a.calls !== b.calls) return b.calls - a.calls;
    return a.name.localeCompare(b.name);
  });
}

function summarizeEdges(messages: readonly AgentMessage[]): MessageEdgeSummary[] {
  const byKey = new Map<string, MessageEdgeSummary>();
  for (const msg of messages) {
    if (msg.from === msg.to) continue;
    const key = `${msg.from}->${msg.to}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, {
        from: msg.from,
        to: msg.to,
        count: 1,
        lastAt: msg.at,
        lastSummary: msg.summary,
        channels: [msg.channel]
      });
    } else {
      existing.count += 1;
      if (timeMs(msg.at) >= timeMs(existing.lastAt)) {
        existing.lastAt = msg.at;
        existing.lastSummary = msg.summary;
      }
      if (!existing.channels.includes(msg.channel)) existing.channels.push(msg.channel);
    }
  }
  return [...byKey.values()].sort((a, b) => b.count - a.count);
}

function buildWorkers(options: {
  status: FarmProjectSnapshot["status"];
  activeItem: FarmProjectSnapshot["activeItem"];
  activeCommands: readonly { pid: number; command: string }[];
  sessions: readonly TirionLabourSession[];
  messages: readonly AgentMessage[];
  toolCalls: readonly ToolCallEvent[];
  spendEntries: readonly SpendEntry[];
  riskyHandoffs: number;
  hasReport: boolean;
}): FarmWorker[] {
  const { status, activeItem, activeCommands, sessions, messages, toolCalls, spendEntries, riskyHandoffs, hasReport } = options;
  const activeWorkerId =
    status === "running" && activeItem ? stepWorker(activeItem.activeStep) : undefined;
  const runningTirion = sessions.find((s) => s.status === "running");

  const agentSpend = spendEntries.filter((e) => e.source === "agent").reduce((acc, e) => acc + e.usd, 0);
  const tirionSpend = spendEntries.filter((e) => e.source === "tirion").reduce((acc, e) => acc + e.usd, 0);

  return WORKER_BLUEPRINTS.map((bp) => {
    const sent = messages.filter((m) => m.from === bp.id && m.to !== bp.id);
    const recv = messages.filter((m) => m.to === bp.id && m.from !== bp.id);
    const myTools = toolCalls.filter((t) => t.worker === bp.id);
    const lastSent = sent[0];
    const lastTool = myTools[0];

    let state: WorkerState = "resting";
    let currentTask = bp.idleTask;
    let speech = bp.idleSpeech;
    let currentTool = lastTool?.tool;
    let currentToolOrigin = lastTool?.origin;

    if (status === "running") {
      if (bp.id === "foreman") {
        state = "communicating";
        currentTask = activeItem
          ? `Supervising ${activeItem.name} (${activeItem.activeStep})`
          : "Coordinating night workflow checkpoints";
        speech = activeItem
          ? `Keep ${activeItem.name} moving through ${activeItem.activeStep}!`
          : "Dispatching next crate down the lane.";
      } else if (bp.id === "tirion" && (runningTirion || activeWorkerId === "tirion")) {
        state = "toiling";
        const activeCall = myTools.find((t) => t.status === "running") ?? lastTool;
        currentTool = activeCall?.tool ?? "shell";
        currentToolOrigin = activeCall?.origin ?? "builtin";
        currentTask = runningTirion
          ? `${runningTirion.jobKind} on ${runningTirion.itemPkg ?? "worktree"} (${runningTirion.mode} mode)`
          : `Forging fix for ${activeItem?.name ?? "package"}`;
        speech =
          runningTirion?.latestThought ??
          (activeCall ? `Swinging ${activeCall.tool}: ${oneLine(activeCall.target, 70)}` : "Hammering out a clean patch!");
      } else if (bp.id === activeWorkerId && activeItem) {
        state = bp.id === "gatekeeper" && activeItem.activeStep === "gate" ? "waiting" : "toiling";
        currentTask = `${activeItem.activeStep} on ${activeItem.name} (${activeItem.from} -> ${activeItem.to})`;
        speech =
          state === "waiting"
            ? `Polling CI & SonarQube for ${activeItem.name}${activeItem.prNumber ? ` PR #${activeItem.prNumber}` : ""}...`
            : `Working ${activeItem.name} at ${bp.station}!`;
        if (activeCommands[0] && (bp.id === "upgrader" || bp.id === "tester" || bp.id === "scout")) {
          speech = `Running ${activeCommands[0].command} (pid ${activeCommands[0].pid})`;
        }
      }
    } else if (status === "interrupted" && bp.id === "foreman") {
      state = "alert";
      currentTask = "Shift interrupted; ready to resume from last atomic checkpoint";
      speech = "Power cut! Ready to resume without duplicate PRs.";
    }

    if (bp.id === "maintainer" && riskyHandoffs > 0 && state === "resting") {
      state = "alert";
      currentTask = `Holding ${riskyHandoffs} risky upgrade handoff(s) for human signature`;
      speech = `${riskyHandoffs} risky upgrade(s) parked safely at my gate.`;
    }

    if (state === "resting" && (lastSent || lastTool)) {
      currentTask = lastSent ? lastSent.summary : `${lastTool?.tool}: ${lastTool?.target ?? ""}`;
      if (bp.id === "reporter" && hasReport) {
        speech = "Morning edition printed and delivered!";
      } else if (lastSent) {
        speech = oneLine(lastSent.summary, 84);
      }
    }

    const costUsd =
      bp.id === "tirion"
        ? tirionSpend
        : bp.id === "triage"
          ? agentSpend * 0.8
          : bp.id === "reporter"
            ? agentSpend * 0.2
            : 0;

    return {
      id: bp.id,
      name: bp.name,
      roleTitle: bp.roleTitle,
      station: bp.station,
      kind: bp.kind,
      model: bp.model,
      state,
      currentTask,
      currentTool,
      currentToolOrigin,
      speech,
      stats: {
        tasksHandled: Math.max(sent.length, myTools.filter((t) => t.category === "omega_workflow").length),
        messagesSent: sent.length,
        messagesReceived: recv.length,
        toolCalls: myTools.length,
        costUsd
      }
    };
  });
}

/**
 * Builds a complete, strictly read-only snapshot of every target project's Omega workers,
 * inter-agent message passing, and provided vs built-in tool usage.
 */
export function buildFarmSnapshot(options: {
  cwd?: string;
  env?: Env;
  alive?: (pid: number) => boolean;
} = {}): FarmSnapshot {
  const { cwd = ".", env = process.env, alive = isAlive } = options;
  const secrets = secretsFrom(env);
  const nowIso = new Date().toISOString();
  const projects: FarmProjectSnapshot[] = [];

  for (const name of discoverConfigs(cwd)) {
    const full = join(cwd, name);
    let cfg;
    try {
      cfg = loadConfig(full, env);
    } catch {
      continue;
    }

    const relRuns = runsDirFor(name, cfg.target.repo);
    const relState = stateDirFor(name, cfg.target.repo);
    const runsDir = join(cwd, relRuns);
    const stateDir = join(cwd, relState);

    const night = readJson<Night & { finished: boolean }>(join(stateDir, "current-night.json"));
    const lockPid = Number(readJson<number>(join(stateDir, "crew.lock")) ?? Number.NaN);
    const pid = Number.isInteger(lockPid) && lockPid > 0 ? lockPid : undefined;
    const isRunning = pid !== undefined && alive(pid);
    const status: FarmProjectSnapshot["status"] = !night
      ? "idle"
      : night.finished
        ? "finished"
        : isRunning
          ? "running"
          : "interrupted";

    const queue = night
      ? (readJson<Queue>(join(stateDir, `queue-${night.key}.json`)) ?? readJson<Queue>(join(stateDir, "queue.json")))
      : readJson<Queue>(join(stateDir, "queue.json"));

    const savedItems: ItemState[] = (queue?.items ?? []).flatMap((q) => savedState(stateDir, q.id) ?? []);
    const runningItem = savedItems.find((s) => s.status === "running");

    const logEvents = night ? readEvents(join(runsDir, night.date, "events.jsonl")) : [];
    const lastItemEvent = [...logEvents].reverse().find((e) => e.item?.pkg === runningItem?.name);
    const doneSteps = runningItem?.done ?? [];
    const activeStep =
      runningItem
        ? lastItemEvent?.kind === "START" && lastItemEvent.message === "triage"
          ? "triage"
          : (STEPS.find((s) => !doneSteps.includes(s)) ?? "publish")
        : undefined;

    const spendEntries = night
      ? (readJson<{ entries: SpendEntry[] }>(join(stateDir, `budget-${night.date}.json`))?.entries ?? [])
      : [];
    const tirionUsd = spendEntries.filter((e) => e.source === "tirion").reduce((a, e) => a + e.usd, 0);
    const agentUsd = spendEntries.filter((e) => e.source === "agent").reduce((a, e) => a + e.usd, 0);

    const activeCommands = isRunning ? readActiveCommands(stateDir, alive) : [];
    const tirion = collectTirionArtifacts(stateDir, secrets, isRunning);
    const omega = parseOmegaTraceArtifacts(stateDir, secrets, isRunning);
    const hasOmegaWorkflowToolSpans = omega.toolCalls.some((t) => t.category === "omega_workflow");
    const handoffNotes = readParkedHandoffs(stateDir, secrets);
    const logDerived = deriveLogArtifacts(logEvents, hasOmegaWorkflowToolSpans, handoffNotes, spendEntries, nowIso);

    const allToolCalls = [...tirion.toolCalls, ...omega.toolCalls, ...logDerived.fallbackTools].sort(
      (a, b) => timeMs(b.at) - timeMs(a.at)
    );
    const allMessages = [...tirion.messages, ...omega.messages, ...logDerived.messages].sort(
      (a, b) => timeMs(b.at) - timeMs(a.at)
    );

    const toolInventory = buildToolInventory(cwd, stateDir, allToolCalls);
    const providedItems = toolInventory.filter((t) => t.origin === "provided");
    const builtinItems = toolInventory.filter((t) => t.origin === "builtin");

    const activeItemObj: FarmProjectSnapshot["activeItem"] =
      runningItem && activeStep
        ? {
            id: runningItem.id,
            name: runningItem.name,
            from: runningItem.from,
            to: runningItem.to,
            activeStep,
            doneSteps: [...doneSteps],
            prNumber: runningItem.pr?.number,
            prUrl: runningItem.pr?.url
          }
        : undefined;

    const hasReport = night ? existsSync(join(runsDir, night.date, "morning-report.html")) : false;
    const edges = summarizeEdges(allMessages);
    const riskyCount = Math.max(
      logDerived.riskyHandoffs,
      (queue?.parked ?? []).filter((p) => p.shipped && p.severity !== undefined).length
    );

    const workers = buildWorkers({
      status,
      activeItem: activeItemObj,
      activeCommands,
      sessions: tirion.sessions,
      messages: allMessages,
      toolCalls: allToolCalls,
      spendEntries,
      riskyHandoffs: riskyCount,
      hasReport
    });

    projects.push({
      configFile: basename(name),
      repo: cfg.target.repo,
      baseBranch: cfg.target.baseBranch,
      sonarProjectKey: cfg.target.sonarProjectKey,
      runsDir: relRuns,
      stateDir: relState,
      nightDate: night?.date,
      status,
      pid: isRunning ? pid : undefined,
      activeCommands,
      activeItem: activeItemObj,
      counts: {
        queued: queue?.items.length ?? 0,
        ready: savedItems.filter((s) => s.status === "ready").length,
        needsHuman: savedItems.filter((s) => s.status === "needs_human").length,
        parked: savedItems.filter((s) => s.status === "parked").length,
        running: savedItems.filter((s) => s.status === "running").length,
        riskyHandoffs: riskyCount
      },
      spend: {
        totalUsd: tirionUsd + agentUsd,
        capNightUsd: cfg.budgets.maxNightUsd,
        agentUsd,
        tirionUsd
      },
      toolSummary: {
        providedTotal: providedItems.length,
        providedUsed: providedItems.filter((t) => t.used).length,
        providedCalls: providedItems.reduce((a, t) => a + t.calls, 0),
        builtinTotal: builtinItems.length,
        builtinUsed: builtinItems.filter((t) => t.used).length,
        builtinCalls: builtinItems.reduce((a, t) => a + t.calls, 0),
        denials: toolInventory.reduce((a, t) => a + t.denials, 0)
      },
      workers,
      edges,
      messages: allMessages.slice(0, 220),
      toolInventory,
      toolCalls: allToolCalls.slice(0, 260),
      labourSessions: tirion.sessions.slice(0, 32)
    });
  }

  return {
    generatedAt: nowIso,
    workflowSteps: STEPS,
    projects
  };
}




