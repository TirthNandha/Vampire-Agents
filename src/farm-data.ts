import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import type { SpendEntry } from "./budget.js";
import { loadConfig, runsDirFor, stateDirFor, type Env } from "./config.js";
import {
  BUILTIN_TOOL_SEEDS,
  CREW_BLUEPRINTS,
  PROVIDED_OMEGA_TOOLS,
  discoverProvidedMcpTools,
  type FriendId,
  type FriendProp,
  type MessageChannel,
  type ToolCategory,
  type ToolOrigin,
  type WorkerId,
  type WorkerState
} from "./crew-cast.js";
import { AGENT_MODEL } from "./models.js";
import type { Queue } from "./queue.js";
import { savedNight } from "./saved-night.js";
import { isAlive, type Night } from "./state/night.js";
import { readEvents, redact, secretsFrom, type LogEvent } from "./tools/log.js";
import { FIXER_MODEL } from "./tools/tirion.js";
import { STEPS, type ItemState } from "./workflows/item.js";
import { savedState } from "./workflows/night.js";

export {
  CREW_BLUEPRINTS,
  discoverProvidedMcpTools,
  type FriendId,
  type FriendProp,
  type MessageChannel,
  type ToolCategory,
  type ToolOrigin,
  type WorkerId,
  type WorkerState
} from "./crew-cast.js";

export interface FarmWorker {
  id: WorkerId;
  friend: FriendId;
  name: string;
  omegaRole: string;
  kind: "omega_workflow" | "omega_agent" | "omega_subagent";
  model: string;
  prop: FriendProp;
  state: WorkerState;
  currentTask: string;
  currentTool?: string | undefined;
  currentToolOrigin?: ToolOrigin | undefined;
  speech: string;
  stats: {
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

export interface CrewLogFrame {
  id: string;
  at: string;
  source: "log" | "omega" | "tirion";
  logKind: string;
  from: WorkerId;
  to?: WorkerId | undefined;
  channel: MessageChannel;
  itemPkg?: string | undefined;
  step?: string | undefined;
  tool?: string | undefined;
  toolOrigin?: ToolOrigin | undefined;
  rawLog: string;
  summary: string;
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
  timeline: CrewLogFrame[];
}

export interface FarmSnapshot {
  generatedAt: string;
  workflowSteps: readonly string[];
  projects: FarmProjectSnapshot[];
}

export function discoverConfigs(cwd: string): string[] {
  if (!existsSync(cwd)) return [];
  const names = readdirSync(cwd).filter((n) => /^nightshift(?:\..+)?\.config\.json$/.test(n));
  return names.sort((a, b) => (a === "nightshift.config.json" ? -1 : b === "nightshift.config.json" ? 1 : a.localeCompare(b)));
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
  return jobKind === "triage-read" ? "triage" : "night-shift-item";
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
    case "triage":
      return "triage";
    case "fix":
    case "ci-fix":
    case "ci_fix":
    case "sonar-fix":
    case "sonar_fix":
      return "tirion";
    case "upgrade":
    case "test":
    case "draft-pr":
    case "draft_pr":
    case "gate":
    case "publish":
      return "night-shift-item";
    case "report":
      return "reporter";
    default:
      return "night-shift";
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
  const out: ParsedResultFile[] = [];
  for (const name of safeReaddir(dir).filter((f) => f.endsWith(".json"))) {
    const parsed = readCachedFile<ParsedResultFile | undefined>(join(dir, name), (raw, mtimeMs) => {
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

interface ParsedSessionArtifacts {
  session: TirionLabourSession;
  messages: AgentMessage[];
  toolCalls: ToolCallEvent[];
}

function parseTirionHomeSession(
  sessDir: string,
  resultBySession: ReadonlyMap<string, ParsedResultFile>,
  secrets: readonly string[],
  isNightAlive: boolean
): ParsedSessionArtifacts | undefined {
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
  }>(join(sessDir, "metadata.json"));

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
    thoughts: string[];
    finalReply: string;
    finalAt?: string | undefined;
    toolCalls: ToolCallEvent[];
    denials: number;
  }>(join(sessDir, "events.jsonl"), (raw) => {
    let promptText = "";
    const thoughts: string[] = [];
    let finalReply = "";
    let finalAt: string | undefined;
    let denials = 0;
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
      } else if (ev.kind === "reasoning") {
        const inner = asRecord(payload["payload"]);
        const summaries = Array.isArray(inner?.["summary"]) ? (inner["summary"] as unknown[]) : [];
        const joined = summaries.filter((s): s is string => typeof s === "string" && s.trim().length > 0).join(" ").trim();
        if (joined) thoughts.push(joined);
      } else if (ev.kind === "tool_call") {
        const callId = typeof payload["call_id"] === "string" ? payload["call_id"] : `${sessionId}-${callOrder.length}`;
        if (callsById.has(callId)) continue;
        const rawTool = typeof payload["tool"] === "string" ? payload["tool"] : String(ev.summary ?? "tool");
        const args = asRecord(payload["arguments"]);
        const pres = asRecord(payload["presentation"]);
        const unwrapped = unwrapTirionTool(rawTool, args);
        const action = typeof pres?.["action"] === "string" ? pres["action"] : unwrapped.origin === "provided" ? "mcp" : "run";
        const entry: ToolCallEvent = {
          id: callId,
          at,
          worker: "tirion",
          tool: unwrapped.tool,
          origin: unwrapped.origin,
          category: unwrapped.category,
          action,
          target: summarizeToolTarget(unwrapped.tool, unwrapped.innerArgs, pres),
          status: endedMs === undefined && isNightAlive ? "running" : "ok",
          itemPkg,
          sessionId,
          detail: unwrapped.innerArgs ? JSON.stringify(unwrapped.innerArgs, null, 2).slice(0, 1200) : undefined
        };
        callsById.set(callId, entry);
        callOrder.push(entry);
      } else if (ev.kind === "tool_completed") {
        const existing = callsById.get(typeof payload["call_id"] === "string" ? payload["call_id"] : "");
        if (existing) {
          const st = payload["status"];
          existing.status = st === "error" || st === "failed" ? "error" : st === "denied" ? "denied" : "ok";
          if (typeof payload["duration_ms"] === "number") existing.durationMs = payload["duration_ms"];
        }
      } else if (ev.kind === "tool_result") {
        const outObj = asRecord(payload["output"]);
        const existing = callsById.get(typeof outObj?.["call_id"] === "string" ? outObj["call_id"] : "");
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
      } else if (ev.kind === "assistant_completed" && typeof payload["text"] === "string" && payload["text"].trim()) {
        finalReply = payload["text"].trim();
        finalAt = at;
      }
    }
    return { promptText, thoughts, finalReply, finalAt, toolCalls: callOrder, denials };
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
  const latestThoughtRaw = parsedEvents?.thoughts.at(-1);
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
          ? `Inspect ${itemPkg ?? "dependency"} reachability (--mode ask)`
          : `Repair ${itemPkg ?? "worktree"} (${jobKind}, --mode build)`,
      body: cleanPrompt.slice(0, 2400),
      meta: { model: meta?.model ?? FIXER_MODEL, status }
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
      meta: { model: meta?.model ?? FIXER_MODEL, costUsd, durationMs: Math.max(0, lastMs - startedMs), status }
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
    toolCalls: rawTools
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
      worker: "night-shift",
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
  return (
    readCachedFile<RawTraceEvent[]>(join(stateDir, "omega-traces.json"), (raw) => {
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) return parsed as RawTraceEvent[];
        const rec = asRecord(parsed);
        if (Array.isArray(rec?.["events"])) return rec["events"] as RawTraceEvent[];
      } catch {
        // Fallback when read mid-append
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
  if (id.includes("item")) return "night-shift-item";
  if (id.includes("tirion")) return "tirion";
  return "night-shift";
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
      runAgentByRunId.set(runId, agentWorkerFromId(data["agentId"] ?? data["agentName"]));
    } else if (ev.kind === "tool.started") {
      const rawName = String(data["name"] ?? "tool");
      const normName = rawName.replaceAll("-", "_");
      const callId = String(data["callId"] ?? ev.id ?? `omega_tool_${idx}`);
      const isHandoff = normName === "omega_handoff";
      const entry: ToolCallEvent = {
        id: callId,
        at,
        worker: isHandoff ? "triage" : stepWorker(normName),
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
      const existing = openTools.get(String(data["callId"] ?? ""));
      if (existing) {
        existing.status = data["ok"] === false ? "error" : "ok";
        if (typeof data["durationMs"] === "number") existing.durationMs = data["durationMs"];
        openTools.delete(String(data["callId"] ?? ""));
      }
    } else if (ev.kind === "model.requested") {
      const worker = runAgentByRunId.get(runId) ?? "triage";
      const model = String(data["requestModel"] ?? data["model"] ?? AGENT_MODEL);
      const turn = typeof data["turn"] === "number" ? data["turn"] : 0;
      openModels.set(`${runId}:${turn}`, { at, worker, model, turn });
    } else if (ev.kind === "model.responded") {
      const turn = typeof data["turn"] === "number" ? data["turn"] : 0;
      const req = openModels.get(`${runId}:${turn}`);
      const worker = req?.worker ?? runAgentByRunId.get(runId) ?? "triage";
      const model = String(data["responseModel"] ?? req?.model ?? AGENT_MODEL);
      const usage = asRecord(data["usage"]);
      const inTok = typeof usage?.["inputTokens"] === "number" ? usage["inputTokens"] : 0;
      const outTok = typeof usage?.["outputTokens"] === "number" ? usage["outputTokens"] : 0;
      const totalTok = typeof usage?.["totalTokens"] === "number" ? usage["totalTokens"] : inTok + outTok;
      const dur = req?.at && at ? Math.max(0, Date.parse(at) - Date.parse(req.at)) : undefined;
      const hasHandoff = data["hasHandoff"] === true;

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

      const toWorker: WorkerId = hasHandoff ? "maintainer" : worker === "reporter" ? "maintainer" : "night-shift-item";
      if (worker !== toWorker) {
        messages.push({
          id: `msg_llm_${ev.id ?? idx}`,
          at,
          from: worker,
          to: toWorker,
          channel: hasHandoff ? "handoff" : "model",
          summary: hasHandoff
            ? `omega_handoff escalated to Maintainer via ${model}`
            : `${model} turn #${turn + 1} (${inTok} in / ${outTok} out tokens)`,
          meta: { model, tokens: totalTok, durationMs: dur, status: "ok" }
        });
      }
    } else if (ev.kind === "agent.message.sent" || ev.kind === "agent.task.delegated") {
      const from = agentWorkerFromId(data["fromAgentId"] ?? data["sender"]);
      const to = agentWorkerFromId(data["toAgentId"] ?? data["recipient"] ?? "maintainer");
      const text = redact(String(data["summary"] ?? data["reason"] ?? ev.kind), secrets);
      if (from !== to) {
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
  }

  return { messages, toolCalls };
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
  const notes: ParkedHandoffNote[] = [];
  for (const name of safeReaddir(dir).filter((f) => f.startsWith("parked-") && f.endsWith(".json"))) {
    const full = join(dir, name);
    const data = readJson<{ handoff?: string }>(full);
    if (!data?.handoff) continue;
    let mtime = Date.now();
    try {
      mtime = statSync(full).mtimeMs;
    } catch {
      // keep fallback
    }
    notes.push({
      file: name,
      pkg: name.slice("parked-".length, -".json".length),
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
): { messages: AgentMessage[]; fallbackTools: ToolCallEvent[]; riskyHandoffs: number; resumes: number } {
  const messages: AgentMessage[] = [];
  const fallbackTools: ToolCallEvent[] = [];
  let riskyHandoffs = handoffNotes.length;
  let resumes = 0;
  const seenHandoffText = new Set<string>();

  const pushWorkflowTool = (id: string, at: string, worker: WorkerId, tool: string, target: string, status: "ok" | "error" = "ok", itemPkg?: string) => {
    if (!hasOmegaWorkflowToolSpans) {
      fallbackTools.push({ id, at, worker, tool, origin: "provided", category: "omega_workflow", action: "workflow", target, status, itemPkg });
    }
  };

  for (const [idx, ev] of events.entries()) {
    const at = toIso(ev.at, fallbackIso);
    const pkg = ev.item?.pkg;

    if (ev.kind === "START" && ev.message === "new night") {
      pushWorkflowTool(`fb-scout-${idx}`, at, "night-shift", "scout", "audit + outdated + dependency tree");
      pushWorkflowTool(`fb-drain-${idx}`, at, "night-shift", "drain", "atomic queue drain");
    } else if (ev.kind === "RESUME") {
      resumes += 1;
    } else if (ev.kind === "START" && ev.message === "triage" && pkg) {
      messages.push({
        id: `log-triage-req-${idx}`,
        at,
        from: "night-shift",
        to: "triage",
        channel: "workflow",
        itemPkg: pkg,
        summary: `Triage ${pkg} (${ev.item?.from} -> ${ev.item?.to})`
      });
    } else if (ev.kind === "STEP" && ev.step === "triage") {
      messages.push({
        id: `log-triage-out-${idx}`,
        at,
        from: "triage",
        to: "night-shift-item",
        channel: "verdict",
        itemPkg: pkg,
        summary: oneLine(ev.message, 160),
        body: ev.message
      });
    } else if (ev.kind === "STEP" && ev.step === "upgrade") {
      pushWorkflowTool(`fb-upgrade-${idx}`, at, "night-shift-item", "upgrade", `${pkg ?? "item"} (${ev.message})`, "ok", pkg);
    } else if (ev.kind === "STEP" && ev.step === "test") {
      const passed = ev.message.startsWith("PASS");
      pushWorkflowTool(`fb-test-${idx}`, at, "night-shift-item", "test", `${pkg ?? "item"}: ${oneLine(ev.message, 90)}`, passed ? "ok" : "error", pkg);
      if (!passed) {
        messages.push({
          id: `log-test-fail-${idx}`,
          at,
          from: "night-shift-item",
          to: "tirion",
          channel: "workflow",
          itemPkg: pkg,
          summary: `Baseline regression on ${pkg ?? "item"}: ${oneLine(ev.message, 130)}`
        });
      }
    } else if (ev.kind === "STEP" && (ev.step === "fix" || ev.step === "ci-fix" || ev.step === "sonar-fix")) {
      const toolName = ev.step.replace("-", "_");
      pushWorkflowTool(`fb-${toolName}-${idx}`, at, "tirion", toolName, `${pkg ?? "item"}: ${oneLine(ev.message, 90)}`, ev.message.startsWith("no fix") ? "error" : "ok", pkg);
      messages.push({
        id: `log-fix-${idx}`,
        at,
        from: "tirion",
        to: "night-shift-item",
        channel: "verdict",
        itemPkg: pkg,
        summary: `${ev.step}: ${ev.message}`
      });
    } else if (ev.kind === "STEP" && ev.step === "draft-pr") {
      pushWorkflowTool(`fb-draft-pr-${idx}`, at, "night-shift-item", "draft_pr", `${pkg ?? "item"}: ${ev.message}`, "ok", pkg);
    } else if (ev.kind === "STEP" && ev.step === "gate") {
      const failed = ev.message.includes("CI failure") || ev.message.includes("SonarQube ERROR");
      if (!ev.message.startsWith("waiting")) {
        pushWorkflowTool(`fb-gate-${idx}`, at, "night-shift-item", "gate", `${pkg ?? "item"}: ${oneLine(ev.message, 90)}`, failed ? "error" : "ok", pkg);
      }
      if (failed) {
        messages.push({
          id: `log-gate-${idx}`,
          at,
          from: "night-shift-item",
          to: "tirion",
          channel: "gate",
          itemPkg: pkg,
          summary: oneLine(ev.message, 160)
        });
      }
    } else if (ev.kind === "STEP" && ev.step === "item") {
      pushWorkflowTool(`fb-publish-${idx}`, at, "night-shift-item", "publish", `${pkg ?? "item"}: ${oneLine(ev.message, 90)}`, "ok", pkg);
      messages.push({
        id: `log-publish-${idx}`,
        at,
        from: "night-shift-item",
        to: "maintainer",
        channel: "gate",
        itemPkg: pkg,
        summary: oneLine(ev.message, 160),
        body: ev.message
      });
    } else if (ev.kind === "PARK") {
      if (/Triage handed it to a person|needs a person/i.test(ev.message)) {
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
        const fromWorker = stepWorker(ev.step);
        const toWorker: WorkerId = fromWorker === "night-shift" ? "maintainer" : "night-shift";
        messages.push({
          id: `log-park-${idx}`,
          at,
          from: fromWorker,
          to: toWorker,
          channel: "workflow",
          itemPkg: pkg,
          summary: oneLine(ev.message, 160),
          body: ev.message
        });
      }
    } else if (ev.kind === "END" && !ev.item) {
      pushWorkflowTool(`fb-report-${idx}`, at, "reporter", "report", ev.message);
      messages.push({
        id: `log-night-end-${idx}`,
        at,
        from: "night-shift",
        to: "reporter",
        channel: "workflow",
        summary: `Shift complete: ${ev.message}`
      });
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
      worker: "tirion",
      tool: "omega_spend_ledger",
      origin: "builtin",
      category: "omega_builtin",
      action: "budget",
      target: `${entry.itemId} · ${entry.source} $${entry.usd.toFixed(3)}`,
      status: "ok",
      itemPkg: entry.itemId
    });
  }

  return { messages, fallbackTools, riskyHandoffs, resumes };
}

function formatRawLogLine(ev: LogEvent, at: string): string {
  const hhmmss = at.slice(11, 19);
  const pkg = ev.item?.pkg ? ` ${ev.item.pkg}` : "";
  const step = ev.step ? ` [${ev.step}]` : "";
  return `${hhmmss} ${ev.kind}${pkg}${step} ${ev.message}`;
}

function buildWholeLogTimeline(options: {
  logEvents: readonly LogEvent[];
  tirionMessages: readonly AgentMessage[];
  tirionTools: readonly ToolCallEvent[];
  omegaMessages: readonly AgentMessage[];
  handoffNotes: readonly ParkedHandoffNote[];
  hasReport: boolean;
  fallbackIso: string;
}): CrewLogFrame[] {
  const { logEvents, tirionMessages, tirionTools, omegaMessages, handoffNotes, hasReport, fallbackIso } = options;
  const frames: (CrewLogFrame & { _ord: number })[] = [];
  let ord = 0;
  const seenHandoffText = new Set<string>();

  for (const [idx, ev] of logEvents.entries()) {
    const at = toIso(ev.at, fallbackIso);
    const pkg = ev.item?.pkg;
    const rawLog = formatRawLogLine(ev, at);
    let from: WorkerId = stepWorker(ev.step);
    let to: WorkerId | undefined;
    let channel: MessageChannel = "workflow";
    let tool: string | undefined;
    let toolOrigin: ToolOrigin | undefined;
    let summary = ev.message;

    if (ev.kind === "START" && ev.message === "new night") {
      from = "night-shift";
      to = "triage";
      tool = "scout";
      toolOrigin = "provided";
      summary = "Night shift opened: Scout built the ranked dependency queue";
    } else if (ev.kind === "RESUME") {
      from = "night-shift";
      to = "night-shift-item";
      tool = "drain";
      toolOrigin = "provided";
      summary = `Resumed from checkpoint: ${ev.message}`;
    } else if (ev.kind === "START" && ev.message === "triage") {
      from = "night-shift";
      to = "triage";
      summary = `Dispatch ${pkg ?? "package"} (${ev.item?.from ?? ""} -> ${ev.item?.to ?? ""}) for reachability triage`;
    } else if (ev.kind === "STEP" && ev.step === "triage") {
      from = "triage";
      to = "night-shift-item";
      channel = "verdict";
      summary = `${pkg ? `${pkg}: ` : ""}${oneLine(ev.message, 140)}`;
    } else if (ev.kind === "STEP" && ev.step === "upgrade") {
      from = "night-shift-item";
      tool = "upgrade";
      toolOrigin = "provided";
      summary = `${pkg ? `${pkg}: ` : ""}${oneLine(ev.message, 140)}`;
    } else if (ev.kind === "STEP" && ev.step === "test") {
      from = "night-shift-item";
      const passed = ev.message.startsWith("PASS");
      if (!passed) to = "tirion";
      tool = "test";
      toolOrigin = "provided";
      summary = `${pkg ? `${pkg}: ` : ""}${oneLine(ev.message, 140)}`;
    } else if (ev.kind === "STEP" && (ev.step === "fix" || ev.step === "ci-fix" || ev.step === "sonar-fix")) {
      from = "tirion";
      to = "night-shift-item";
      channel = "verdict";
      tool = ev.step.replace("-", "_");
      toolOrigin = "provided";
      summary = `${pkg ? `${pkg} ` : ""}${ev.step}: ${oneLine(ev.message, 140)}`;
    } else if (ev.kind === "STEP" && ev.step === "draft-pr") {
      from = "night-shift-item";
      to = "maintainer";
      channel = "gate";
      tool = "draft_pr";
      toolOrigin = "provided";
      summary = `${pkg ? `${pkg}: ` : ""}${oneLine(ev.message, 140)}`;
    } else if (ev.kind === "STEP" && ev.step === "gate") {
      from = "night-shift-item";
      const failed = ev.message.includes("CI failure") || ev.message.includes("SonarQube ERROR");
      if (failed) to = "tirion";
      else if (!ev.message.startsWith("waiting")) to = "maintainer";
      channel = "gate";
      tool = "gate";
      toolOrigin = "provided";
      summary = `${pkg ? `${pkg}: ` : ""}${oneLine(ev.message, 140)}`;
    } else if (ev.kind === "STEP" && ev.step === "item") {
      from = "night-shift-item";
      to = "maintainer";
      channel = "gate";
      tool = "publish";
      toolOrigin = "provided";
      summary = `${pkg ? `${pkg}: ` : ""}${oneLine(ev.message, 140)}`;
    } else if (ev.kind === "STEP" && ev.step === "report") {
      from = "reporter";
      to = "maintainer";
      tool = "report";
      toolOrigin = "provided";
      summary = `Morning handover report: ${oneLine(ev.message, 140)}`;
    } else if (ev.kind === "PARK") {
      if (/Triage handed it to a person|needs a person/i.test(ev.message)) {
        seenHandoffText.add(ev.message);
        from = "triage";
        to = "maintainer";
        channel = "handoff";
        tool = "omega_handoff";
        toolOrigin = "builtin";
      } else {
        from = stepWorker(ev.step);
        to = from === "night-shift" ? "maintainer" : "night-shift";
      }
      summary = `${pkg ? `${pkg}: ` : ""}${oneLine(ev.message, 140)}`;
    } else if (ev.kind === "BUDGET-STOP") {
      from = "tirion";
      to = "night-shift";
      tool = "omega_spend_ledger";
      toolOrigin = "builtin";
      summary = oneLine(ev.message, 140);
    } else if (ev.kind === "RETRY") {
      from = stepWorker(ev.step);
      to = "tirion";
      summary = `${pkg ? `${pkg}: ` : ""}${oneLine(ev.message, 140)}`;
    } else if (ev.kind === "END" && ev.item) {
      from = "night-shift-item";
      to = "night-shift";
      summary = `${pkg}: ${oneLine(ev.message, 140)}`;
    } else if (ev.kind === "END") {
      from = "night-shift";
      to = "reporter";
      tool = "report";
      toolOrigin = "provided";
      summary = `Shift complete: ${oneLine(ev.message, 140)}`;
    }

    frames.push({
      id: `tl-log-${idx}`,
      at,
      source: "log",
      logKind: ev.kind,
      from,
      to,
      channel,
      itemPkg: pkg,
      step: ev.step,
      tool,
      toolOrigin,
      rawLog,
      summary,
      _ord: ord++
    });
  }

  for (const m of [...tirionMessages, ...omegaMessages]) {
    frames.push({
      id: `tl-msg-${m.id}`,
      at: m.at,
      source: m.id.startsWith("msg_llm_") || m.id.startsWith("a2a_") ? "omega" : "tirion",
      logKind: m.channel.toUpperCase(),
      from: m.from,
      to: m.to,
      channel: m.channel,
      itemPkg: m.itemPkg,
      rawLog: `${m.at.slice(11, 19)} ${m.channel.toUpperCase()} ${m.from} -> ${m.to} ${m.summary}`,
      summary: m.summary,
      _ord: ord++
    });
  }

  for (const tc of tirionTools) {
    if (tc.tool === "omega_subagent_supervisor") continue;
    frames.push({
      id: `tl-tool-${tc.id}`,
      at: tc.at,
      source: "tirion",
      logKind: "TOOL",
      from: tc.worker,
      channel: "workflow",
      itemPkg: tc.itemPkg,
      tool: tc.tool,
      toolOrigin: tc.origin,
      rawLog: `${tc.at.slice(11, 19)} TOOL [${tc.origin.toUpperCase()}] ${tc.tool} ${tc.target}`,
      summary: `${tc.tool}: ${oneLine(tc.target, 120)}`,
      _ord: ord++
    });
  }

  for (const note of handoffNotes) {
    if ([...seenHandoffText].some((t) => t.includes(note.handoff.slice(0, 32)))) continue;
    frames.push({
      id: `tl-handoff-${note.file}`,
      at: note.at,
      source: "omega",
      logKind: "HANDOFF",
      from: "triage",
      to: "maintainer",
      channel: "handoff",
      itemPkg: note.pkg,
      tool: "omega_handoff",
      toolOrigin: "builtin",
      rawLog: `${note.at.slice(11, 19)} HANDOFF ${note.pkg} triage -> maintainer ${oneLine(note.handoff, 120)}`,
      summary: `Approval required (${note.pkg}): ${oneLine(note.handoff, 130)}`,
      _ord: ord++
    });
  }

  frames.sort((a, b) => {
    const dt = timeMs(a.at) - timeMs(b.at);
    return dt !== 0 ? dt : a._ord - b._ord;
  });

  if (hasReport && frames.length > 0) {
    const lastAt = frames.at(-1)!.at;
    frames.push({
      id: "tl-report-delivered",
      at: lastAt,
      source: "log",
      logKind: "REPORT",
      from: "reporter",
      to: "maintainer",
      channel: "verdict",
      tool: "report",
      toolOrigin: "provided",
      rawLog: `${lastAt.slice(11, 19)} REPORT reporter -> maintainer Morning handover report & Friends comic delivered`,
      summary: "Morning handover report & Friends comic delivered for review",
      _ord: ord
    });
  }

  return frames.map(({ _ord: _unused, ...rest }) => {
    void _unused;
    return rest;
  });
}

function buildToolInventory(cwd: string, stateDir: string, toolCalls: readonly ToolCallEvent[]): ToolInventoryItem[] {
  const mcpSeeds = discoverProvidedMcpTools(cwd, stateDir);
  const map = new Map<string, ToolInventoryItem>();

  for (const seed of [...PROVIDED_OMEGA_TOOLS, ...mcpSeeds, ...BUILTIN_TOOL_SEEDS]) {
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
          : `Built-in ${call.worker} tool invoked during execution.`,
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
  counts: FarmProjectSnapshot["counts"];
  parkedQueueCount: number;
  spend: FarmProjectSnapshot["spend"];
  resumes: number;
  hasReport: boolean;
}): FarmWorker[] {
  const { status, activeItem, activeCommands, sessions, messages, toolCalls, counts, parkedQueueCount, spend, resumes, hasReport } = options;
  const activeWorkerId = status === "running" && activeItem ? stepWorker(activeItem.activeStep) : undefined;
  const runningTirion = sessions.find((s) => s.status === "running");
  const suspects = counts.queued + parkedQueueCount;
  const needsTotal = counts.needsHuman + counts.riskyHandoffs;
  const spentText = `$${spend.totalUsd.toFixed(2)} of $${spend.capNightUsd.toFixed(2)}`;

  return CREW_BLUEPRINTS.map((bp) => {
    const sent = messages.filter((m) => m.from === bp.id && m.to !== bp.id);
    const recv = messages.filter((m) => m.to === bp.id && m.from !== bp.id);
    const myTools = toolCalls.filter((t) => t.worker === bp.id);
    const lastTool = myTools[0];

    let state: WorkerState = "resting";
    let prop: FriendProp = bp.defaultProp;
    let currentTool = lastTool?.tool;
    let currentToolOrigin = lastTool?.origin;
    let currentTask: string;
    let speech: string;

    if (bp.id === "night-shift") {
      if (status === "interrupted") {
        state = "alert";
        prop = "plug";
        currentTask = "Interrupted; atomic checkpoints ready to resume";
        speech = "Someone pulled the plug! Ready to resume and skip what was already done.";
      } else if (status === "running") {
        state = "communicating";
        prop = resumes > 0 ? "plug" : "guitar";
        currentTask = activeItem ? `Draining ${activeItem.name} (${activeItem.activeStep})` : "Running night-shift workflow";
        speech =
          resumes > 0
            ? `Someone pulled the plug ${resumes} time(s). We came back and skipped what was already done.`
            : `I wrote a song about your ${counts.queued} package(s). It's called "Smelly Dependency".`;
      } else {
        prop = resumes > 0 ? "plug" : "guitar";
        currentTask = counts.queued > 0 ? `${counts.queued} queued package(s)` : "Waiting for night run";
        speech =
          resumes > 0
            ? `Someone pulled the plug ${resumes} time(s). Checkpoints kept every finished step.`
            : counts.queued > 0
              ? `I wrote a song about your ${counts.queued} package(s). It's called "Smelly Dependency".`
              : "No packages on tonight's setlist yet.";
      }
    } else if (bp.id === "triage") {
      if (activeWorkerId === "triage" && activeItem) {
        state = "toiling";
        currentTask = `Triaging ${activeItem.name} (${activeItem.from} -> ${activeItem.to})`;
        speech = `Checking if ${activeItem.name} actually ships and runs. That's a BIG difference!`;
      } else {
        currentTask = suspects > 0 ? `${suspects} suspect(s) triaged` : "Waiting for Scout queue";
        speech =
          counts.parked > 0
            ? `${counts.parked} parked tonight. WE WERE ON A BREAK!`
            : suspects > 0
              ? `${suspects} suspect(s) on the board. Reachability makes a BIG difference!`
              : "No suspects tonight. I'm almost disappointed.";
      }
    } else if (bp.id === "maintainer") {
      if (needsTotal > 0) {
        state = "alert";
        currentTask = `${needsTotal} item(s) waiting for human signature`;
        speech = `Wait. Did anyone merge anything? ${needsTotal} waiting for human approval.`;
      } else if (counts.ready > 0) {
        currentTask = `${counts.ready} verified PR(s) ready to review`;
        speech = `${counts.ready} upgrade(s) ready to merge. Before coffee, even.`;
      } else {
        currentTask = "Human approval gate (never auto-merges)";
        speech = "Wait. Did anyone merge anything?";
      }
    } else if (bp.id === "night-shift-item") {
      if (activeWorkerId === "night-shift-item" && activeItem) {
        state = activeItem.activeStep === "gate" ? "waiting" : "toiling";
        currentTask = `${activeItem.activeStep} on ${activeItem.name} (${activeItem.from} -> ${activeItem.to})`;
        if (activeCommands[0]) {
          speech = `Running ${activeCommands[0].command} (pid ${activeCommands[0].pid}) — rules control the fun!`;
        } else if (state === "waiting") {
          speech = `Checking CI & SonarQube for ${activeItem.name}${activeItem.prNumber ? ` PR #${activeItem.prNumber}` : ""}...`;
        } else {
          speech = `Running ${activeItem.activeStep} on ${activeItem.name}. Not one smudge!`;
        }
      } else {
        prop = counts.ready > 0 ? "spray" : "papers";
        currentTask = counts.ready > 0 ? `${counts.ready} PR(s) passed CI & SonarQube` : "8-step item & quality gate workflow";
        speech =
          counts.ready > 0
            ? `${counts.ready} pull request(s) passed the gate. Not one smudge!`
            : `${counts.queued} package(s) on the list. Rules control the fun!`;
      }
    } else if (bp.id === "tirion") {
      if (status === "running" && (runningTirion || activeWorkerId === "tirion")) {
        state = "toiling";
        prop = "laptop";
        const activeCall = myTools.find((t) => t.status === "running") ?? lastTool;
        currentTool = activeCall?.tool ?? "shell";
        currentToolOrigin = activeCall?.origin ?? "builtin";
        currentTask = runningTirion
          ? `${runningTirion.jobKind} on ${runningTirion.itemPkg ?? "worktree"} (--mode ${runningTirion.mode})`
          : `Patching ${activeItem?.name ?? "package"}`;
        speech =
          runningTirion?.latestThought ??
          (activeCall ? `${activeCall.tool}: ${oneLine(activeCall.target, 64)}` : `${spentText} spent. Patching in sandbox!`);
      } else {
        currentTask = `${sessions.length} Tirion session(s) · ${spentText}`;
        speech = `${spentText} spent. Joey doesn't share budget!`;
      }
    } else {
      if (activeWorkerId === "reporter") {
        state = "toiling";
        currentTask = "Writing morning handover report";
        speech = "Writing the handover report through the 4-gate firewall.";
      } else if (hasReport) {
        currentTask = "Morning handover report & comic delivered";
        speech =
          needsTotal > 0
            ? `NO! ${needsTotal} need your signature. We're going to bed.`
            : counts.ready > 0
              ? `NO! ${counts.ready} ready for you. We're going to bed.`
              : "NO! Nothing to sign. We're going to bed.";
      } else {
        prop = "laptop";
        currentTask = "Waiting for shift completion";
        speech = `Could this night BE any busier? ${counts.ready + counts.needsHuman + counts.parked} item(s) handled so far.`;
      }
    }

    const costUsd = bp.id === "tirion" ? spend.tirionUsd : bp.id === "triage" || bp.id === "reporter" ? spend.agentUsd : 0;

    return {
      id: bp.id,
      friend: bp.friend,
      name: bp.name,
      omegaRole: bp.omegaRole,
      kind: bp.kind,
      model: bp.model,
      prop,
      state,
      currentTask,
      currentTool,
      currentToolOrigin,
      speech,
      stats: {
        messagesSent: sent.length,
        messagesReceived: recv.length,
        toolCalls: myTools.length,
        costUsd
      }
    };
  });
}

/** Builds a read-only Friends × real Omega Crew snapshot for one or all configured target repositories. */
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
    let cfg;
    try {
      cfg = loadConfig(join(cwd, name), env);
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
    // No crew state here (reset, or the night ran on another machine): use the latest run log
    const saved = night ? undefined : savedNight(runsDir);
    const status: FarmProjectSnapshot["status"] = !night
      ? (saved?.status ?? "idle")
      : night.finished
        ? "finished"
        : isRunning
          ? "running"
          : "interrupted";

    const queue = night
      ? (readJson<Queue>(join(stateDir, `queue-${night.key}.json`)) ?? readJson<Queue>(join(stateDir, "queue.json")))
      : saved
        ? undefined
        : readJson<Queue>(join(stateDir, "queue.json"));

    const savedItems: ItemState[] =
      saved?.items ?? (queue?.items ?? []).flatMap((q) => savedState(stateDir, q.id) ?? []);
    const runningItem = saved ? undefined : savedItems.find((s) => s.status === "running");

    const logDate =
      night?.date ??
      safeReaddir(runsDir)
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && existsSync(join(runsDir, d, "events.jsonl")))
        .sort((a, b) => a.localeCompare(b))
        .at(-1);
    const logEvents = logDate ? readEvents(join(runsDir, logDate, "events.jsonl")) : [];
    const lastItemEvent = [...logEvents].reverse().find((e) => e.item?.pkg === runningItem?.name);
    const doneSteps = runningItem?.done ?? [];
    const activeStep = runningItem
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
    const allMessages = [...tirion.messages, ...omega.messages, ...logDerived.messages]
      .filter((m) => m.from !== m.to)
      .sort((a, b) => timeMs(b.at) - timeMs(a.at));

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

    const hasReport = logDate ? existsSync(join(runsDir, logDate, "morning-report.html")) : false;
    const timeline = buildWholeLogTimeline({
      logEvents,
      tirionMessages: tirion.messages,
      tirionTools: tirion.toolCalls,
      omegaMessages: omega.messages,
      handoffNotes,
      hasReport,
      fallbackIso: nowIso
    });
    const edges = summarizeEdges(allMessages);
    const riskyCount = Math.max(
      logDerived.riskyHandoffs,
      (queue?.parked ?? []).filter((p) => p.shipped && p.severity !== undefined).length
    );

    const counts: FarmProjectSnapshot["counts"] = {
      queued: saved?.queued ?? queue?.items.length ?? 0,
      ready: savedItems.filter((s) => s.status === "ready").length,
      needsHuman: savedItems.filter((s) => s.status === "needs_human").length,
      parked: savedItems.filter((s) => s.status === "parked").length,
      running: savedItems.filter((s) => s.status === "running").length,
      riskyHandoffs: riskyCount
    };
    const spend: FarmProjectSnapshot["spend"] = {
      totalUsd: saved?.totalUsd ?? tirionUsd + agentUsd,
      capNightUsd: saved?.capUsd ?? cfg.budgets.maxNightUsd,
      agentUsd,
      tirionUsd
    };

    const workers = buildWorkers({
      status,
      activeItem: activeItemObj,
      activeCommands,
      sessions: tirion.sessions,
      messages: allMessages,
      toolCalls: allToolCalls,
      counts,
      parkedQueueCount: queue?.parked.length ?? 0,
      spend,
      resumes: logDerived.resumes,
      hasReport
    });

    projects.push({
      configFile: basename(name),
      repo: cfg.target.repo,
      baseBranch: cfg.target.baseBranch,
      sonarProjectKey: cfg.target.sonarProjectKey,
      runsDir: relRuns,
      stateDir: relState,
      nightDate: night?.date ?? saved?.date,
      status,
      pid: isRunning ? pid : undefined,
      activeCommands,
      activeItem: activeItemObj,
      counts,
      spend,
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
      messages: allMessages.slice(0, 160),
      toolInventory,
      toolCalls: allToolCalls.slice(0, 200),
      labourSessions: tirion.sessions.slice(0, 24),
      timeline
    });
  }

  return {
    generatedAt: nowIso,
    workflowSteps: STEPS,
    projects
  };
}
