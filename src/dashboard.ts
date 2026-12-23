import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { basename, dirname, join } from "node:path";
import type { SpendEntry } from "./budget.js";
import { loadConfig, runsDirFor, stateDirFor, type Env } from "./config.js";
import { buildFarmSnapshot, discoverConfigs, type FarmProjectSnapshot } from "./farm-data.js";
import { CREW_CLIENT_JS, CREW_CSS, CREW_VIEW_HTML } from "./farm-ui.js";
import type { Queue } from "./queue.js";
import { savedNight } from "./saved-night.js";
import { isAlive, type Night } from "./state/night.js";
import { FONT_LINKS, THEME_CSS } from "./theme.js";
import { readEvents, redact, secretsFrom, type LogEvent } from "./tools/log.js";
import { STEPS, type ItemState } from "./workflows/item.js";
import { savedState } from "./workflows/night.js";

export { discoverConfigs } from "./farm-data.js";

export interface FutureAgiStatus {
  cloudEnabled: boolean;
  misconfigured: boolean;
  projectName: string;
  baseUrl: string;
  captureContent: boolean;
  otlpEndpoint: string | undefined;
  studioReady: boolean;
  studioKeyFile: string | undefined;
}

export interface TirionSessionSummary {
  file: string;
  at: string;
  model: string;
  outcome: string;
  classification: string;
  toolCalls: number;
  denials: number;
  costUsd: number;
  excerpt: string;
  detail: string;
}

export interface OmegaTraceSummary {
  traceId: string;
  name: string;
  events: number;
  startedAt: string;
  durationMs: number;
  hasError: boolean;
  kinds: string[];
}

export interface ProjectCommands {
  startNight: string;
  preflight: string;
  plan: string;
  traces: string;
  studio: string;
  itemPrefix: string;
}

export interface ProjectDashboard {
  configFile: string;
  repo: string;
  baseBranch: string;
  sonarProjectKey: string;
  runsDir: string;
  stateDir: string;
  capNightUsd: number;
  capItemUsd: number;
  nightDate: string | undefined;
  /** True when this machine has no crew state for the project, so the night is rebuilt from its run log. */
  fromLog: boolean;
  status: "idle" | "running" | "finished" | "interrupted";
  pid: number | undefined;
  counts: { queued: number; parkedQueue: number; ready: number; needsHuman: number; parked: number; running: number };
  spend: { totalUsd: number; tirionUsd: number; agentUsd: number; tirionRuns: number; agentRuns: number };
  omegaTraceEvents: number;
  omegaTraces: OmegaTraceSummary[];
  activeItem: ItemState | undefined;
  items: ItemState[];
  tirionSessions: TirionSessionSummary[];
  recentEvents: LogEvent[];
  hasReport: boolean;
  commands: ProjectCommands;
  crew?: FarmProjectSnapshot | undefined;
}

export interface DashboardSnapshot {
  generatedAt: string;
  workflowSteps: readonly string[];
  futureAgi: FutureAgiStatus;
  projects: ProjectDashboard[];
}

const DEFAULT_FI_PROJECT = "Vampires-Agents-NightShift";

/** Ensures `<stateDir>/omega-traces.json` exists as a valid JSON array so `omega trace list` never hits ENOENT. */
export function ensureTraceFile(traceFile: string): void {
  if (existsSync(traceFile)) return;
  mkdirSync(dirname(traceFile), { recursive: true });
  writeFileSync(traceFile, "[]\n");
}

/**
 * Sets Omega's default local trace file (`<stateDir>/omega-traces.json`) and Future AGI project
 * name when unset. When `FI_API_KEY` and `FI_SECRET_KEY` are present, `@future-agi/omega-core`
 * automatically streams `AGENT`, `LLM`, `TOOL` and `CHAIN` traceAI spans to Future AGI Cloud.
 */
export function configureOmegaTracing(
  targetEnv: Record<string, string | undefined>,
  stateDir: string
): FutureAgiStatus {
  targetEnv["FI_PROJECT_NAME"] ||= DEFAULT_FI_PROJECT;
  const traceFile = targetEnv["OMEGA_TRACE_FILE"] || join(stateDir, "omega-traces.json");
  targetEnv["OMEGA_TRACE_FILE"] = traceFile;
  ensureTraceFile(traceFile);
  return describeFutureAgi(targetEnv);
}

/** Reads Future AGI Cloud, OTLP and local Omega Studio status without exposing secret values. */
export function describeFutureAgi(env: Env, cwd = "."): FutureAgiStatus {
  const hasApi = Boolean(env["FI_API_KEY"]?.trim());
  const hasSecret = Boolean(env["FI_SECRET_KEY"]?.trim());
  const disabled = /^(off|false|0|no|disabled)$/i.test(env["OMEGA_FI_TRACING"]?.trim() ?? "");
  const captureContent = /^(true|1|on|yes|enabled)$/i.test(env["OMEGA_FI_CAPTURE_CONTENT"]?.trim() ?? "");
  const keyPath = join(cwd, ".omega", "studio.key");
  return {
    cloudEnabled: hasApi && hasSecret && !disabled,
    misconfigured: hasApi !== hasSecret,
    projectName: env["FI_PROJECT_NAME"]?.trim() || DEFAULT_FI_PROJECT,
    baseUrl: env["FI_BASE_URL"]?.trim() || "https://api.futureagi.com",
    captureContent,
    otlpEndpoint: env["OTEL_EXPORTER_OTLP_ENDPOINT"]?.trim() || undefined,
    studioReady: existsSync(join(cwd, "omega.studio.json")),
    studioKeyFile: existsSync(keyPath) ? ".omega/studio.key" : undefined
  };
}

function readJson<T>(file: string): T | undefined {
  try {
    return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : undefined;
  } catch {
    return undefined;
  }
}

function readTirionSessions(stateDir: string, secrets: readonly string[], limit = 16): TirionSessionSummary[] {
  const dir = join(stateDir, "tirion-results");
  if (!existsSync(dir)) return [];
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((name) => ({ name, mtime: statSync(join(dir, name)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime)
    .slice(0, limit);
  return files.map(({ name, mtime }) => {
    const raw = readJson<{
      effective_model?: string;
      outcome?: { status?: string };
      exit_classification?: string;
      tools?: { calls?: number };
      permissions?: { denied?: number };
      usage?: { session?: { estimated_usd_micros?: number } };
      final_text?: string;
      error?: string;
    }>(join(dir, name));
    const full = redact((raw?.final_text || raw?.error || "").trim(), secrets);
    return {
      file: name,
      at: new Date(mtime).toISOString(),
      model: raw?.effective_model ?? "gemini-4-neon",
      outcome: raw?.outcome?.status ?? "unknown",
      classification: raw?.exit_classification ?? (raw?.outcome?.status === "completed" ? "ok" : "error"),
      toolCalls: raw?.tools?.calls ?? 0,
      denials: raw?.permissions?.denied ?? 0,
      costUsd: (raw?.usage?.session?.estimated_usd_micros ?? 0) / 1_000_000,
      excerpt: full.replaceAll(/\s+/g, " ").slice(0, 160),
      detail: full.slice(0, 1600)
    };
  });
}

interface RawOmegaTraceEvent {
  traceId?: string;
  kind?: string;
  timestamp?: string;
  at?: string;
  data?: Record<string, unknown>;
}

function readOmegaTraces(stateDir: string): { totalEvents: number; runs: OmegaTraceSummary[] } {
  const file = join(stateDir, "omega-traces.json");
  const parsed = readJson<RawOmegaTraceEvent[] | { events?: RawOmegaTraceEvent[] }>(file);
  const events = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.events) ? parsed.events : [];
  const grouped = new Map<string, RawOmegaTraceEvent[]>();
  for (const ev of events) {
    const id = typeof ev?.traceId === "string" && ev.traceId ? ev.traceId : "trace_local";
    const list = grouped.get(id) ?? [];
    list.push(ev);
    grouped.set(id, list);
  }
  const runs: OmegaTraceSummary[] = [];
  for (const [traceId, list] of grouped) {
    const times = list
      .map((e) => Date.parse(String(e.timestamp ?? e.at ?? "")))
      .filter((t) => Number.isFinite(t));
    const first = times.length > 0 ? Math.min(...times) : 0;
    const last = times.length > 0 ? Math.max(...times) : 0;
    const startEv = list.find((e) => e.kind === "run.started" || e.kind === "workflow.started");
    const data = startEv?.data ?? {};
    const name = String(data["agentName"] ?? data["agentId"] ?? data["workflowName"] ?? data["workflowId"] ?? "Omega Run");
    const kinds = [...new Set(list.map((e) => e.kind).filter((k): k is string => Boolean(k)))];
    const hasError = kinds.some((k) => k.endsWith(".failed") || k === "run.error");
    runs.push({
      traceId,
      name,
      events: list.length,
      startedAt: first > 0 ? new Date(first).toISOString() : "",
      durationMs: Math.max(0, last - first),
      hasError,
      kinds: kinds.slice(0, 6)
    });
  }
  runs.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  return { totalEvents: events.length, runs: runs.slice(0, 20) };
}

/** Fills a project that has no crew state with its latest logged night, if there is one. */
function withSavedNight(project: ProjectDashboard, runsDir: string): ProjectDashboard {
  const saved = savedNight(runsDir);
  if (!saved) return project;
  const count = (status: ItemState["status"]) => saved.items.filter((item) => item.status === status).length;
  return {
    ...project,
    fromLog: true,
    nightDate: saved.date,
    status: saved.status,
    capNightUsd: saved.capUsd ?? project.capNightUsd,
    counts: {
      queued: saved.queued,
      parkedQueue: 0,
      ready: count("ready"),
      needsHuman: count("needs_human"),
      parked: count("parked"),
      running: count("running")
    },
    spend: { totalUsd: saved.totalUsd, tirionUsd: 0, agentUsd: 0, tirionRuns: saved.tirionRuns, agentRuns: 0 },
    items: saved.items,
    activeItem: undefined,
    recentEvents: [...saved.events].reverse(),
    hasReport: existsSync(join(runsDir, saved.date, "morning-report.html"))
  };
}

export function buildDashboardSnapshot(options: {
  cwd?: string;
  env?: Env;
  alive?: (pid: number) => boolean;
} = {}): DashboardSnapshot {
  const { cwd = ".", env = process.env, alive = isAlive } = options;
  const secrets = secretsFrom(env);
  const crewByConfig = new Map(buildFarmSnapshot({ cwd, env, alive }).projects.map((p) => [p.configFile, p]));
  const projects: ProjectDashboard[] = [];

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
    if (existsSync(stateDir)) ensureTraceFile(join(stateDir, "omega-traces.json"));
    const night = readJson<Night & { finished: boolean }>(join(stateDir, "current-night.json"));
    const lockPid = Number(readJson<number>(join(stateDir, "crew.lock")) ?? Number.NaN);
    const pid = Number.isInteger(lockPid) && lockPid > 0 ? lockPid : undefined;
    const isRunning = pid !== undefined && alive(pid);
    const status: ProjectDashboard["status"] = !night
      ? "idle"
      : night.finished
        ? "finished"
        : isRunning
          ? "running"
          : "interrupted";

    const queue = night
      ? (readJson<Queue>(join(stateDir, `queue-${night.key}.json`)) ?? readJson<Queue>(join(stateDir, "queue.json")))
      : readJson<Queue>(join(stateDir, "queue.json"));
    const items = (queue?.items ?? []).map(
      (q) =>
        savedState(stateDir, q.id) ??
        ({ id: q.id, name: q.name, from: q.from, to: q.to, status: "running", reason: "queued" } as ItemState)
    );
    const savedOnly = (queue?.items ?? []).flatMap((q) => savedState(stateDir, q.id) ?? []);
    const activeItem = savedOnly.find((s) => s.status === "running");

    const entries = night
      ? (readJson<{ entries: SpendEntry[] }>(join(stateDir, `budget-${night.date}.json`))?.entries ?? [])
      : [];
    const tirionEntries = entries.filter((e) => e.source === "tirion");
    const agentEntries = entries.filter((e) => e.source === "agent");
    const sum = (list: SpendEntry[]) => list.reduce((acc, e) => acc + e.usd, 0);

    const events = night ? readEvents(join(runsDir, night.date, "events.jsonl")) : [];
    const hasReport = night ? existsSync(join(runsDir, night.date, "morning-report.html")) : false;
    const traces = readOmegaTraces(stateDir);
    const isDefault = basename(name) === "nightshift.config.json";
    const envPrefix = isDefault ? "" : `NIGHTSHIFT_CONFIG=${basename(name)} `;

    const project: ProjectDashboard = {
      configFile: basename(name),
      repo: cfg.target.repo,
      baseBranch: cfg.target.baseBranch,
      sonarProjectKey: cfg.target.sonarProjectKey,
      runsDir: relRuns,
      stateDir: relState,
      capNightUsd: cfg.budgets.maxNightUsd,
      capItemUsd: cfg.budgets.maxItemUsd,
      nightDate: night?.date,
      fromLog: false,
      status,
      pid: isRunning ? pid : undefined,
      counts: {
        queued: queue?.items.length ?? 0,
        parkedQueue: queue?.parked.length ?? 0,
        ready: savedOnly.filter((s) => s.status === "ready").length,
        needsHuman: savedOnly.filter((s) => s.status === "needs_human").length,
        parked: savedOnly.filter((s) => s.status === "parked").length,
        running: savedOnly.filter((s) => s.status === "running").length
      },
      spend: {
        totalUsd: sum(entries),
        tirionUsd: sum(tirionEntries),
        agentUsd: sum(agentEntries),
        tirionRuns: tirionEntries.length,
        agentRuns: agentEntries.length
      },
      omegaTraceEvents: traces.totalEvents,
      omegaTraces: traces.runs,
      activeItem,
      items,
      tirionSessions: readTirionSessions(stateDir, secrets),
      recentEvents: events.slice(-80).reverse(),
      hasReport,
      commands: {
        startNight: isDefault ? "npm run night" : `npm run night -- ${basename(name)}`,
        preflight: `${envPrefix}npm run preflight`,
        plan: `${envPrefix}npm run nightshift -- plan`,
        traces: `omega trace list --trace-file ${relState}/omega-traces.json`,
        studio: "npm run studio",
        itemPrefix: `${envPrefix}npm run nightshift -- item`
      },
      crew: crewByConfig.get(basename(name))
    };
    projects.push(night ? project : withSavedNight(project, runsDir));
  }

  return {
    generatedAt: new Date().toISOString(),
    workflowSteps: STEPS,
    futureAgi: describeFutureAgi(env, cwd),
    projects
  };
}

export interface DashboardHtmlOptions {
  /** True when exporting a self-contained static snapshot (loads api/dashboard.json without SSE polling). */
  staticSnapshot?: boolean;
  /** Relative path prefix to the exported site root (e.g. "./" at root, "../" inside /crew/). */
  basePrefix?: string;
}

export function dashboardHtml(
  defaultView: "pipeline" | "crew" = "pipeline",
  options: DashboardHtmlOptions = {}
): string {
  const pipActive = defaultView === "pipeline";
  const crewActive = defaultView === "crew";
  const isStatic = Boolean(options.staticSnapshot);
  const basePrefix = options.basePrefix ?? "./";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Vampire Agents</title>
${FONT_LINKS}
<style>
${THEME_CSS}
  body{min-height:100vh;display:flex;flex-direction:column}
  button{font:inherit;color:inherit;cursor:pointer}

  .topbar{display:flex;align-items:center;justify-content:space-between;gap:var(--space-16);padding:var(--space-12) var(--space-24);border-bottom:1.5px solid var(--color-line)}
  .brand{display:flex;align-items:center;gap:var(--space-12);font:var(--text-24) var(--font-display);color:var(--color-secondary)}
  .brand svg{flex:none}
  .top-actions{display:flex;align-items:center;gap:var(--space-8);flex-wrap:wrap}
  .hint{color:var(--color-muted);font-size:var(--text-14)}
  th,.side-label,.kpi span,.inspector-grid .label{font:var(--text-14)/1.5 var(--font-mono);text-transform:uppercase;letter-spacing:.04em;color:var(--color-muted)}
  kbd{padding:0 var(--space-4);border:1.5px solid var(--color-line);border-radius:var(--radius-sm);color:var(--color-muted)}

  .layout{display:grid;grid-template-columns:280px minmax(0,1fr);flex:1;min-height:0}
  @media(max-width:960px){.layout{grid-template-columns:1fr}}
  .sidebar{background:var(--color-wash);border-right:1.5px solid var(--color-line);padding:var(--space-24) var(--space-16);display:flex;flex-direction:column;gap:var(--space-24)}
  .side-label{margin:0 0 var(--space-8)}
  .repo-btn{width:100%;text-align:left;background:var(--color-surface);border:1.5px solid var(--color-line);border-radius:var(--radius-doodle);padding:var(--space-12);margin-bottom:var(--space-8)}
  .repo-btn:hover{border-color:var(--color-primary)}
  .repo-btn.active{border-color:var(--color-ink);background:var(--color-primary-soft)}
  .repo-row{display:flex;align-items:center;justify-content:space-between;gap:var(--space-8)}
  .repo-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .repo-sub{display:flex;justify-content:space-between;font-size:var(--text-14);color:var(--color-muted);margin-top:var(--space-4)}
  .mini-bar{height:6px;border-radius:var(--radius-pill);background:var(--color-line);overflow:hidden;margin-top:var(--space-8);display:flex}
  .mini-bar > i{display:block;height:100%}

  .dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--color-line);margin-right:var(--space-8);vertical-align:middle}
  .dot.running{background:var(--color-success);animation:pulse 1.6s infinite}
  .dot.finished{background:var(--color-secondary)}
  .dot.interrupted{background:var(--color-warning)}
  @keyframes pulse{0%,100%{opacity:1}50%{opacity:.35}}

  .btn{display:inline-flex;align-items:center;gap:var(--space-4);padding:var(--space-4) var(--space-12);border:1.5px solid var(--color-ink);border-radius:var(--radius-doodle);background:var(--color-surface);color:var(--color-secondary);font-size:var(--text-14);text-decoration:none}
  .btn:hover{background:var(--color-primary-soft)}
  .btn.primary{background:var(--color-secondary);color:var(--color-surface)}
  .btn.primary:hover{background:var(--color-secondary-hover)}
  .cmd-box{display:flex;align-items:center;justify-content:space-between;gap:var(--space-8);background:var(--color-surface);border:1.5px dashed var(--color-line);border-radius:var(--radius-doodle);padding:var(--space-4) var(--space-8);margin-top:var(--space-8)}
  .cmd-box code{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .copy-btn{padding:0 var(--space-8);font-size:var(--text-14);border:1.5px solid var(--color-line);border-radius:var(--radius-pill);background:var(--color-surface);color:var(--color-secondary)}
  .copy-btn:hover{border-color:var(--color-ink)}

  .workspace{padding:var(--space-24) var(--space-32);overflow-y:auto;display:flex;flex-direction:column;gap:var(--space-24)}
  .proj-head{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:var(--space-16)}
  .proj-title{margin:0;font-size:var(--text-40);line-height:1.2;font-weight:400;display:flex;align-items:center;gap:var(--space-12);flex-wrap:wrap}
  .proj-meta{font-size:var(--text-14);color:var(--color-muted);margin-top:var(--space-8)}

  .subnav{display:flex;gap:var(--space-24);border-bottom:1.5px solid var(--color-line);flex-wrap:wrap}
  .subtab{padding:var(--space-8) 0;border:0;background:none;color:var(--color-muted);font:var(--text-18) var(--font-display)}
  .subtab:hover{color:var(--color-text)}
  .subtab.active{color:var(--color-secondary);text-decoration:underline wavy var(--color-primary);text-decoration-thickness:2px;text-underline-offset:8px}

  .card{background:var(--color-surface);border:1.5px solid var(--color-ink);border-radius:var(--radius-doodle);padding:var(--space-16) var(--space-24)}
  .card-head{display:flex;align-items:center;justify-content:space-between;gap:var(--space-12);flex-wrap:wrap;margin-bottom:var(--space-16)}
  .card-title{margin:0;font-size:var(--text-18);font-weight:400;color:var(--color-secondary)}
  .muted{color:var(--color-muted);font-size:var(--text-14)}

  .stepper{display:grid;grid-template-columns:repeat(8,minmax(96px,1fr));gap:var(--space-8);overflow-x:auto}
  .stage{border:1.5px dashed var(--color-line);border-radius:var(--radius-doodle);padding:var(--space-8) var(--space-12);color:var(--color-muted)}
  .stage .s-num{font:var(--text-14) var(--font-mono)}
  .stage .s-name{font-size:var(--text-16)}
  .stage.done{border-style:solid;border-color:var(--color-success);background:var(--color-success-soft);color:var(--color-text)}
  .stage.active{border-style:solid;border-color:var(--color-primary);background:var(--color-primary-soft);color:var(--color-secondary)}

  .kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:var(--space-16)}
  .kpi{padding:var(--space-12) var(--space-16);border-left:2px dashed var(--color-line)}
  .kpi span{display:block}
  .kpi b{display:block;font-size:var(--text-32);font-weight:400;color:var(--color-secondary);line-height:1.3}
  .kpi small{display:block;font-size:var(--text-14);color:var(--color-muted)}
  .kpi i.mark{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:var(--space-8)}
  .budget-meter{height:6px;border-radius:var(--radius-pill);background:var(--color-line);overflow:hidden;display:flex;margin:var(--space-4) 0}

  .toolbar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--space-12);margin-bottom:var(--space-16)}
  .pills{display:flex;flex-wrap:wrap;gap:var(--space-8)}
  .pill{padding:0 var(--space-12);border:1.5px solid var(--color-line);border-radius:var(--radius-pill);background:var(--color-surface);font-size:var(--text-14);line-height:1.9}
  .pill:hover{border-color:var(--color-ink)}
  .pill.active{background:var(--color-secondary);border-color:var(--color-secondary);color:var(--color-surface)}
  .search{font:var(--text-14) var(--font-primary);color:var(--color-text);background:var(--color-surface);border:1.5px solid var(--color-line);border-radius:var(--radius-doodle);padding:var(--space-4) var(--space-12);min-width:240px}
  .search:focus{border-color:var(--color-ink)}

  .split-pane{display:grid;grid-template-columns:minmax(0,1fr) 360px;gap:var(--space-16);align-items:start}
  .split-pane.closed{grid-template-columns:minmax(0,1fr)}
  @media(max-width:1180px){.split-pane{grid-template-columns:1fr}}
  .scroll{overflow:auto;max-height:28rem}

  table{width:100%;border-collapse:collapse}
  th{text-align:left;padding:var(--space-8);font-weight:400;border-bottom:1.5px solid var(--color-ink)}
  td{padding:var(--space-12) var(--space-8);border-bottom:1.5px dashed var(--color-line);vertical-align:top}
  td.reason{color:var(--color-muted);font-size:var(--text-14);min-width:200px}
  tbody tr.clickable{cursor:pointer}
  tbody tr.clickable:hover,tbody tr.selected{background:var(--color-primary-soft)}
  .detail-row td{background:var(--color-wash)}
  .detail-row pre{margin:0;white-space:pre-wrap}

  #inspector,.split-pane > .card{min-width:0}
  .inspector-grid{display:grid;gap:var(--space-12);overflow-wrap:anywhere}
  .inspector-grid code{white-space:normal}
  .cmd-box{min-width:0}
  .nowrap{white-space:nowrap}
  .inspector-grid .label{display:block}
  .row{display:flex;gap:var(--space-8);flex-wrap:wrap}

  .console{background:var(--color-wash);border-radius:var(--radius-doodle);padding:var(--space-12) var(--space-16);max-height:30rem;overflow-y:auto;font:var(--text-14)/1.7 var(--font-mono)}
  .log-line{padding:2px 0;border-bottom:1px dashed var(--color-line);word-break:break-word}
  .log-ts{color:var(--color-muted);margin-right:var(--space-8)}
  .log-kind{display:inline-block;min-width:64px;font-weight:600;color:var(--color-secondary)}
  .k-PARK{color:var(--color-warning-text)}.k-END{color:var(--color-success-text)}.k-BUDGET-STOP{color:var(--color-danger-text)}
  .log-pkg{color:var(--color-secondary);font-weight:600}
  .log-step{color:var(--color-muted)}

  .report-frame{width:100%;height:74vh;border:1.5px solid var(--color-line);border-radius:var(--radius-doodle);background:var(--color-surface)}
  .empty{padding:var(--space-16);color:var(--color-muted)}
  .toast{position:fixed;bottom:var(--space-24);right:var(--space-24);background:var(--color-secondary);color:var(--color-surface);padding:var(--space-8) var(--space-16);border-radius:var(--radius-doodle);font-size:var(--text-14);opacity:0;pointer-events:none;transition:opacity .18s}
  .toast.show{opacity:1}
  .hidden{display:none!important}
${CREW_CSS}
</style>
</head>
<body>
<header class="topbar">
  <div class="brand">
    <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true" fill="none" stroke="var(--color-secondary)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18.5 4.2c-6.3.4-10.6 5.3-10.2 11.2.4 5.4 5.5 9.6 11.4 8.4-1.6 1.6-4 2.6-6.6 2.6C7.6 26.4 2.7 21.6 2.6 15.7 2.5 9 8.4 3.3 15.4 3.6c1.1 0 2.1.3 3.1.6z"/><path d="M21.5 7.5l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6z" fill="var(--color-primary)" stroke="var(--color-primary)"/></svg>
    <span>Vampire Agents</span>
    <span id="live-pill" class="badge">Connecting&hellip;</span>
  </div>
  <div class="top-actions">
    <span class="hint"><kbd>/</kbd> search &middot; <kbd>1</kbd>&ndash;<kbd>5</kbd> views &middot; <kbd>Esc</kbd> close</span>
    <button class="btn" id="refresh-btn" type="button">Refresh</button>
    <a class="btn" href="https://app.futureagi.com" target="_blank" rel="noreferrer">Future AGI &#8599;</a>
    <a class="btn" href="https://sonarcloud.io/organizations/tirthnandha/projects" target="_blank" rel="noreferrer">SonarQube &#8599;</a>
  </div>
</header>

<div class="layout">
  <aside class="sidebar">
    <div>
      <p class="side-label">Targets</p>
      <div id="repo-list"></div>
    </div>
    <div id="platform-cards"></div>
    <div id="quick-cmds"></div>
  </aside>

  <main class="workspace">
    <div id="proj-header" class="proj-head"></div>

    <nav class="subnav" aria-label="Views">
      <button type="button" class="subtab ${pipActive ? "active" : ""}" data-view="pipeline">Queue</button>
      <button type="button" class="subtab ${crewActive ? "active" : ""}" data-view="crew">Central Perk Crew</button>
      <button type="button" class="subtab" data-view="traces">Tirion &amp; Omega</button>
      <button type="button" class="subtab" data-view="logs">Log</button>
      <button type="button" class="subtab" data-view="report">Morning report</button>
    </nav>

    <div id="view-pipeline" class="${pipActive ? "" : "hidden"}">
      <div id="spotlight" class="card" style="margin-bottom:var(--space-24)"></div>
      <div id="kpis" class="kpis" style="margin-bottom:var(--space-24)"></div>

      <div id="queue-split" class="split-pane closed">
        <div class="card">
          <div class="toolbar">
            <div id="status-pills" class="pills"></div>
            <input id="pkg-search" class="search" type="search" placeholder="Filter by package, PR or reason" aria-label="Filter the queue" autocomplete="off">
          </div>
          <div class="scroll">
            <table>
              <thead><tr><th>Package</th><th>Version</th><th>State</th><th>PR</th><th>Checks</th><th>Why</th></tr></thead>
              <tbody id="queue-tbody"></tbody>
            </table>
          </div>
        </div>
        <div id="inspector" class="card hidden"></div>
      </div>
    </div>
${crewActive ? CREW_VIEW_HTML.replace('id="view-crew" class="hidden"', 'id="view-crew"') : CREW_VIEW_HTML}

    <div id="view-traces" class="hidden">
      <div class="card" style="margin-bottom:var(--space-24)">
        <div class="card-head">
          <h2 class="card-title">Tirion sessions</h2>
          <span class="badge">gemini-4-neon</span>
        </div>
        <p class="muted" style="margin:0 0 var(--space-12)">Click a row to see its output. Secrets are redacted.</p>
        <div class="scroll">
          <table>
            <thead><tr><th>Session</th><th>Outcome</th><th>Class</th><th>Tools</th><th>Cost</th><th>Summary</th></tr></thead>
            <tbody id="tirion-tbody"></tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <h2 class="card-title">Omega traces</h2>
          <span id="trace-cmd-slot"></span>
        </div>
        <div class="scroll">
          <table>
            <thead><tr><th>Trace</th><th>Agent or workflow</th><th>Spans</th><th>Time</th><th>Status</th><th>Inspect</th></tr></thead>
            <tbody id="omega-tbody"></tbody>
          </table>
        </div>
      </div>
    </div>

    <div id="view-logs" class="hidden">
      <div class="card">
        <div class="toolbar">
          <div id="log-pills" class="pills"></div>
          <div class="row" style="align-items:center">
            <input id="log-search" class="search" type="search" placeholder="Search the log" aria-label="Search the log" autocomplete="off">
            <button type="button" class="btn" id="follow-btn">Following</button>
            <button type="button" class="btn" id="copy-logs-btn">Copy</button>
          </div>
        </div>
        <div id="console-box" class="console" role="log" aria-live="polite"></div>
      </div>
    </div>

    <div id="view-report" class="hidden">
      <div class="card">
        <div class="card-head">
          <h2 class="card-title">Morning report</h2>
          <div class="row">
            <button type="button" class="btn" id="reload-report-btn">Reload</button>
            <a id="open-report-link" class="btn primary" href="#" target="_blank" rel="noreferrer">Open in a new tab &#8599;</a>
          </div>
        </div>
        <div id="report-holder"></div>
      </div>
    </div>
  </main>
</div>

<div id="toast" class="toast" role="status">Copied</div>

<script>
const STATIC = ${isStatic ? "true" : "false"};
const BASE_PREFIX = ${JSON.stringify(basePrefix)};
const S = {
  data: null,
  selectedConfig: null,
  view: location.hash === "#crew" ? "crew" : "${defaultView}",
  statusFilter: "all",
  pkgQuery: "",
  selectedItemId: null,
  expandedTirion: new Set(),
  logKind: "all",
  logQuery: "",
  followLogs: true,
  loadedReportKey: null,
  crewWorker: null,
  crewEdge: null,
  crewMsgQuery: "",
  expandedCrewMsgs: new Set(),
  crewToolFilter: "all",
  crewToolQuery: "",
  expandedCrewTools: new Set(),
  crewMode: "live",
  replayPlaying: false,
  replayIndex: 0,
  replaySpeed: 1,
  replayTimer: null,
  _stageSig: null,
  _liveTailByCfg: null,
  _liveBurstUntil: 0,
  _liveBurstId: null,
  sseConnected: false
};

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const badgeTone = (s) => (s === "ready" || s === "running" || s === "completed" || s === "OK" || s === "success") ? "ok" : (s === "needs_human" || s === "interrupted") ? "warn" : (s === "parked" || s === "failed" || s === "ERROR" || s === "failure") ? "err" : "";

const LABELS = { needs_human: "needs you", parked: "parked", ready: "ready", running: "running", finished: "finished", idle: "idle", interrupted: "interrupted" };
const label = (s) => LABELS[s] || s;
// Nothing runs in a saved log: an item without an outcome was cut short
const itemBadge = (p, s) => p.fromLog && s === "running"
  ? '<span class="badge warn">unfinished</span>'
  : '<span class="badge ' + badgeTone(s) + '">' + esc(label(s)) + '</span>';

function toast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove("show"), 1600);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast("Copied: " + text.slice(0, 56));
  } catch {
    toast("Copy failed");
  }
}

function cmdBox(cmd) {
  return '<div class="cmd-box"><code title="' + esc(cmd) + '">' + esc(cmd) + '</code>' +
    '<button type="button" class="copy-btn" data-copy="' + esc(cmd) + '">Copy</button></div>';
}

document.addEventListener("click", (e) => {
  const copyBtn = e.target.closest("[data-copy]");
  if (copyBtn) { e.stopPropagation(); copyText(copyBtn.getAttribute("data-copy")); return; }
  const repoBtn = e.target.closest("[data-repo-config]");
  if (repoBtn) {
    S.selectedConfig = repoBtn.getAttribute("data-repo-config");
    S.selectedItemId = null;
    S.replayIndex = 0;
    S._stageSig = null;
    render();
    return;
  }
  const tabBtn = e.target.closest("[data-view]");
  if (tabBtn) { setView(tabBtn.getAttribute("data-view")); return; }
  const filterBtn = e.target.closest("[data-status-filter]");
  if (filterBtn) { S.statusFilter = filterBtn.getAttribute("data-status-filter"); renderQueue(); return; }
  const logBtn = e.target.closest("[data-log-kind]");
  if (logBtn) { S.logKind = logBtn.getAttribute("data-log-kind"); renderLogs(); return; }
  const itemRow = e.target.closest("[data-item-id]");
  if (itemRow) {
    const id = itemRow.getAttribute("data-item-id");
    S.selectedItemId = S.selectedItemId === id ? null : id;
    renderQueue();
    return;
  }
  const tirionRow = e.target.closest("[data-tirion-file]");
  if (tirionRow) {
    const f = tirionRow.getAttribute("data-tirion-file");
    if (S.expandedTirion.has(f)) S.expandedTirion.delete(f); else S.expandedTirion.add(f);
    renderTraces();
    return;
  }
  const crewWorkerEl = e.target.closest("[data-crew-worker]");
  if (crewWorkerEl) {
    const id = crewWorkerEl.getAttribute("data-crew-worker");
    S.crewWorker = S.crewWorker === id ? null : id;
    renderCrew(currentProject());
    return;
  }
  if (e.target.closest("[data-close-crew-worker]")) {
    S.crewWorker = null;
    renderCrew(currentProject());
    return;
  }
  const crewEdgeBtn = e.target.closest("[data-crew-edge]");
  if (crewEdgeBtn) {
    S.crewEdge = crewEdgeBtn.getAttribute("data-crew-edge") || null;
    renderCrew(currentProject());
    return;
  }
  const crewMsgRow = e.target.closest("[data-crew-msg]");
  if (crewMsgRow) {
    const id = crewMsgRow.getAttribute("data-crew-msg");
    if (S.expandedCrewMsgs.has(id)) S.expandedCrewMsgs.delete(id); else S.expandedCrewMsgs.add(id);
    renderCrew(currentProject());
    return;
  }
  const crewToolPill = e.target.closest("[data-crew-tool-filter]");
  if (crewToolPill) {
    S.crewToolFilter = crewToolPill.getAttribute("data-crew-tool-filter");
    renderCrew(currentProject());
    return;
  }
  const crewToolRow = e.target.closest("[data-crew-tool]");
  if (crewToolRow) {
    const name = crewToolRow.getAttribute("data-crew-tool");
    if (S.expandedCrewTools.has(name)) S.expandedCrewTools.delete(name); else S.expandedCrewTools.add(name);
    renderCrew(currentProject());
  }
});

function setView(v) {
  S.view = v;
  document.querySelectorAll(".subtab").forEach((b) => b.classList.toggle("active", b.getAttribute("data-view") === v));
  ["pipeline", "crew", "traces", "logs", "report"].forEach((name) => {
    document.getElementById("view-" + name).classList.toggle("hidden", name !== v);
  });
  render();
}

document.getElementById("pkg-search").addEventListener("input", (e) => { S.pkgQuery = e.target.value; renderQueue(); });
document.getElementById("log-search").addEventListener("input", (e) => { S.logQuery = e.target.value; renderLogs(); });
document.getElementById("crew-msg-search").addEventListener("input", (e) => { S.crewMsgQuery = e.target.value; renderCrew(currentProject()); });
document.getElementById("crew-tool-search").addEventListener("input", (e) => { S.crewToolQuery = e.target.value; renderCrew(currentProject()); });
document.getElementById("crew-live-btn").addEventListener("click", () => setCrewMode("live"));
document.getElementById("crew-replay-btn").addEventListener("click", () => setCrewMode("replay"));
document.getElementById("rp-play").addEventListener("click", () => {
  if (S.replayPlaying) { stopCrewReplayTimer(); renderCrew(currentProject()); }
  else startCrewReplayTimer();
});
document.getElementById("rp-prev").addEventListener("click", () => {
  stopCrewReplayTimer();
  S.replayIndex = Math.max(0, S.replayIndex - 1);
  renderCrew(currentProject());
});
document.getElementById("rp-next").addEventListener("click", () => {
  stopCrewReplayTimer();
  const max = Math.max(0, getCrewTimeline(currentProject()?.crew).length - 1);
  S.replayIndex = Math.min(max, S.replayIndex + 1);
  renderCrew(currentProject());
});
document.getElementById("rp-speed").addEventListener("click", () => {
  S.replaySpeed = S.replaySpeed === 1 ? 2 : S.replaySpeed === 2 ? 4 : 1;
  if (S.replayPlaying) startCrewReplayTimer();
  else renderCrew(currentProject());
});
document.getElementById("rp-slider").addEventListener("input", (e) => {
  stopCrewReplayTimer();
  S.replayIndex = Number(e.target.value) || 0;
  renderCrew(currentProject());
});
document.getElementById("refresh-btn").addEventListener("click", () => pollNow());
document.getElementById("follow-btn").addEventListener("click", () => {
  S.followLogs = !S.followLogs;
  document.getElementById("follow-btn").textContent = S.followLogs ? "Following" : "Paused";
});
document.getElementById("copy-logs-btn").addEventListener("click", () => {
  const lines = [...document.querySelectorAll("#console-box .log-line")].map((n) => n.textContent).join("\\n");
  copyText(lines || "No log lines");
});
document.getElementById("reload-report-btn").addEventListener("click", () => { S.loadedReportKey = null; renderReport(); });

document.addEventListener("keydown", (e) => {
  if (e.target.matches("input,textarea")) {
    if (e.key === "Escape") e.target.blur();
    return;
  }
  if (e.key === "/") {
    e.preventDefault();
    document.getElementById(S.view === "logs" ? "log-search" : S.view === "crew" ? "crew-msg-search" : "pkg-search").focus();
  }
  else if (e.key === "1") setView("pipeline");
  else if (e.key === "2") setView("crew");
  else if (e.key === "3") setView("traces");
  else if (e.key === "4") setView("logs");
  else if (e.key === "5") setView("report");
  else if (e.key === " " && S.view === "crew") {
    e.preventDefault();
    if (S.crewMode !== "replay") setCrewMode("replay");
    else if (S.replayPlaying) { stopCrewReplayTimer(); renderCrew(currentProject()); }
    else startCrewReplayTimer();
  }
  else if (e.key === "Escape") {
    if (S.selectedItemId) { S.selectedItemId = null; renderQueue(); }
    if (S.crewWorker) { S.crewWorker = null; renderCrew(currentProject()); }
  }
});

${CREW_CLIENT_JS}

function currentProject() {
  if (!S.data?.projects?.length) return null;
  return S.data.projects.find((p) => p.configFile === S.selectedConfig) || S.data.projects[0];
}

function renderSidebar() {
  const { projects, futureAgi: fi } = S.data;
  document.getElementById("repo-list").innerHTML = projects.map((p) => {
    const total = Math.max(1, p.counts.queued);
    const wReady = Math.round((p.counts.ready / total) * 100);
    const wNeeds = Math.round((p.counts.needsHuman / total) * 100);
    const wPark = Math.round((p.counts.parked / total) * 100);
    const doneCount = p.counts.ready + p.counts.needsHuman + p.counts.parked;
    return '<button type="button" class="repo-btn ' + (p.configFile === S.selectedConfig ? "active" : "") + '" data-repo-config="' + esc(p.configFile) + '">' +
      '<div class="repo-name"><i class="dot ' + esc(p.status) + '"></i>' + esc(p.repo.split("/")[1] || p.repo) + '</div>' +
      '<div class="repo-sub"><span>' + esc(label(p.status)) + ' &middot; ' + doneCount + ' of ' + p.counts.queued + ' items</span><span>$' + p.spend.totalUsd.toFixed(2) + '</span></div>' +
      '<div class="mini-bar" aria-hidden="true"><i style="width:' + wReady + '%;background:var(--color-success)"></i><i style="width:' + wNeeds + '%;background:var(--color-warning)"></i><i style="width:' + wPark + '%;background:var(--color-danger)"></i></div>' +
    '</button>';
  }).join("");

  const fiState = fi.cloudEnabled
    ? '<span class="badge ok">sending</span>'
    : fi.misconfigured ? '<span class="badge err">key missing</span>' : '<span class="badge warn">local only</span>';
  document.getElementById("platform-cards").innerHTML =
    '<p class="side-label">Tools</p>' +
    '<div class="repo-row"><span>Future AGI Observe</span>' + fiState + '</div>' +
    '<div class="muted" style="margin:var(--space-4) 0 var(--space-16)">Project <code>' + esc(fi.projectName) + '</code></div>' +
    '<div class="repo-row"><span>Omega Studio</span><span class="badge ' + (fi.studioReady ? "ok" : "") + '">' + (fi.studioReady ? "ready" : "off") + '</span></div>' +
    cmdBox("npm run studio");

  const p = currentProject();
  if (p) {
    document.getElementById("quick-cmds").innerHTML =
      '<p class="side-label">Commands for ' + esc(p.repo.split("/")[1]) + '</p>' +
      cmdBox(p.commands.startNight) +
      cmdBox(p.commands.preflight) +
      cmdBox(p.commands.traces);
  }
}

function renderHeader(p) {
  document.getElementById("proj-header").innerHTML =
    '<div><h1 class="proj-title"><span>' + esc(p.repo) + '</span>' +
      '<span class="badge ' + badgeTone(p.status) + '">' + esc(label(p.status)) + (p.pid ? " &middot; pid " + p.pid : "") + '</span>' +
      (p.fromLog ? '<span class="badge">saved run log &middot; ' + esc(p.nightDate) + '</span>' : '') +
      '<span class="badge">base ' + esc(p.baseBranch) + '</span></h1>' +
      '<div class="proj-meta"><code>' + esc(p.configFile) + '</code> &middot; logs in <code>' + esc(p.runsDir) + '/</code> &middot; state in <code>' + esc(p.stateDir) + '/</code></div></div>' +
    '<div class="row">' +
      '<a class="btn" href="https://github.com/' + esc(p.repo) + '/pulls" target="_blank" rel="noreferrer">Pull requests &#8599;</a>' +
      '<a class="btn" href="https://sonarcloud.io/project/overview?id=' + encodeURIComponent(p.sonarProjectKey) + '" target="_blank" rel="noreferrer">Quality gate &#8599;</a>' +
      (p.hasReport ? '<button type="button" class="btn primary" data-view="report">Morning report</button>' : '') +
    '</div>';
}

function renderSpotlightAndKpis(p) {
  const steps = S.data.workflowSteps;
  const doneSet = new Set(p.activeItem?.done || []);
  const activeStep = p.activeItem ? steps.find((s) => !doneSet.has(s)) : null;
  const stepper = steps.map((s, idx) => {
    const cls = p.activeItem ? (doneSet.has(s) ? "done" : s === activeStep ? "active" : "") : (p.status === "finished" ? "done" : "");
    const mark = cls === "done" ? "&#10003; " : cls === "active" ? "&rarr; " : "";
    return '<div class="stage ' + cls + '"><div class="s-num">0' + (idx + 1) + '</div><div class="s-name">' + mark + esc(s) + '</div></div>';
  }).join("");

  const head = p.activeItem
    ? '<div class="card-head"><h2 class="card-title"><span class="badge ok">now</span> ' +
      esc(p.activeItem.name) + ' <code>' + esc(p.activeItem.from + " → " + p.activeItem.to) + '</code>' +
      (p.activeItem.pr ? ' &middot; <a href="' + esc(p.activeItem.pr.url) + '" target="_blank" rel="noreferrer">PR #' + p.activeItem.pr.number + '</a>' : '') +
      '</h2><span class="muted">step: ' + esc(activeStep || "finishing") + '</span></div>'
    : '<div class="card-head"><h2 class="card-title">Steps for each package</h2>' +
      '<span class="muted">Nothing running right now (' + esc(label(p.status)) + ').</span></div>';
  document.getElementById("spotlight").innerHTML = head + '<div class="stepper">' + stepper + '</div>';

  const cap = Math.max(0.01, p.capNightUsd);
  const wAgent = Math.min(100, (p.spend.agentUsd / cap) * 100);
  // A saved run log has the night's total only, not the split
  const wTirion = Math.min(100 - wAgent, ((p.fromLog ? p.spend.totalUsd : p.spend.tirionUsd) / cap) * 100);
  const doneCount = p.counts.ready + p.counts.needsHuman + p.counts.parked;

  const mark = (color) => '<i class="mark" style="background:var(' + color + ')" aria-hidden="true"></i>';
  document.getElementById("kpis").innerHTML =
    '<div class="kpi"><span>' + mark("--color-success") + 'Ready</span><b>' + p.counts.ready + '</b><small>CI and SonarQube passed</small></div>' +
    '<div class="kpi"><span>' + mark("--color-warning") + 'Need you</span><b>' + p.counts.needsHuman + '</b><small>drafts waiting for a person</small></div>' +
    '<div class="kpi"><span>' + mark("--color-danger") + 'Parked</span><b>' + p.counts.parked + '</b><small>rolled back cleanly</small></div>' +
    '<div class="kpi"><span>Done</span><b>' + doneCount + ' of ' + p.counts.queued + '</b><small>' + (p.fromLog ? 'packages in the queue' : p.counts.parkedQueue + ' major upgrades left for later') + '</small></div>' +
    '<div class="kpi"><span>Spent of $' + p.capNightUsd.toFixed(0) + '</span><b>$' + p.spend.totalUsd.toFixed(2) + '</b>' +
      '<div class="budget-meter" aria-hidden="true"><i style="width:' + wAgent + '%;background:var(--color-secondary)"></i><i style="width:' + wTirion + '%;background:var(--color-primary)"></i></div>' +
      '<small>' + (p.fromLog ? 'Omega and Tirion together' : 'Omega $' + p.spend.agentUsd.toFixed(2) + ' &middot; Tirion $' + p.spend.tirionUsd.toFixed(2)) + '</small></div>' +
    '<div class="kpi"><span>Runs</span><b>' + p.spend.tirionRuns + '</b><small>Tirion runs' + (p.fromLog ? '' : ' &middot; ' + p.omegaTraceEvents + ' Omega trace events') + '</small></div>';
}

function renderQueue() {
  const p = currentProject();
  if (!p) return;
  const counts = {
    all: p.items.length,
    ready: p.items.filter((i) => i.status === "ready").length,
    needs_human: p.items.filter((i) => i.status === "needs_human").length,
    parked: p.items.filter((i) => i.status === "parked").length,
    running: p.items.filter((i) => i.status === "running").length
  };
  const labels = [["all", "All"], ["ready", "Ready"], ["needs_human", "Need you"], ["parked", "Parked"], ["running", p.fromLog ? "Unfinished" : "Waiting"]];
  document.getElementById("status-pills").innerHTML = labels.map(([k, label]) =>
    '<button type="button" class="pill ' + (S.statusFilter === k ? "active" : "") + '" data-status-filter="' + k + '">' +
    label + ' ' + counts[k] + '</button>'
  ).join("");

  const q = S.pkgQuery.trim().toLowerCase();
  const filtered = p.items.filter((it) => {
    if (S.statusFilter !== "all" && it.status !== S.statusFilter) return false;
    if (!q) return true;
    const hay = [it.name, it.from, it.to, it.status, it.reason, it.triage, it.pr?.number ? "#" + it.pr.number : ""].join(" ").toLowerCase();
    return hay.includes(q);
  });

  document.getElementById("queue-tbody").innerHTML = filtered.map((it) =>
    '<tr class="clickable ' + (S.selectedItemId === it.id ? "selected" : "") + '" data-item-id="' + esc(it.id) + '">' +
      '<td><code>' + esc(it.name) + '</code></td>' +
      '<td class="nowrap"><code>' + esc(it.from + " → " + it.to) + '</code></td>' +
      '<td>' + itemBadge(p, it.status) + '</td>' +
      '<td>' + (it.pr ? '<a href="' + esc(it.pr.url) + '" target="_blank" rel="noreferrer" onclick="event.stopPropagation()">#' + it.pr.number + '</a>' : '<span class="muted">&ndash;</span>') + '</td>' +
      '<td><div class="row">' + (it.ci ? '<span class="badge ' + badgeTone(it.ci) + '">CI ' + esc(it.ci === "success" ? "passed" : it.ci) + '</span>' : '') +
        (it.gate ? '<span class="badge ' + badgeTone(it.gate.status) + '">Sonar ' + esc(it.gate.status) + '</span>' : '') +
        (!it.ci && !it.gate ? '<span class="muted">&ndash;</span>' : '') + '</div></td>' +
      '<td class="reason">' + esc((it.reason || it.tests?.summary || "").slice(0, 88)) + '</td>' +
    '</tr>'
  ).join("") || '<tr><td colspan="6" class="empty">Nothing here. Run <code>' + esc(p.commands.plan) + '</code> to build the queue.</td></tr>';

  const chosen = p.items.find((i) => i.id === S.selectedItemId);
  const split = document.getElementById("queue-split");
  const insp = document.getElementById("inspector");
  if (!chosen) {
    split.classList.add("closed");
    insp.classList.add("hidden");
    return;
  }
  split.classList.remove("closed");
  insp.classList.remove("hidden");
  const singleCmd = p.commands.itemPrefix + " " + chosen.id;
  insp.innerHTML =
    '<div class="card-head"><h2 class="card-title"><code>' + esc(chosen.name) + '</code></h2>' +
    '<button type="button" class="copy-btn" aria-label="Close" onclick="S.selectedItemId=null;renderQueue()">Close</button></div>' +
    '<div class="row" style="margin-bottom:var(--space-16)">' +
      itemBadge(p, chosen.status) +
      '<span class="badge">' + esc(chosen.from + " → " + chosen.to) + '</span>' +
      (chosen.fixAttempts ? '<span class="badge">Tirion tries ' + chosen.fixAttempts + '</span>' : '') +
      (chosen.ciFixed ? '<span class="badge ok">CI repaired</span>' : '') +
    '</div>' +
    '<div class="inspector-grid">' +
      '<div><span class="label">Steps done</span><code>' + esc((chosen.done || []).join(" → ") || "none yet") + '</code></div>' +
      (chosen.triage ? '<div><span class="label">Reachability</span>' + esc(chosen.triage) + '</div>' : '') +
      (chosen.tests ? '<div><span class="label">Tests against the baseline</span>' + esc(chosen.tests.summary) + '</div>' : '') +
      (chosen.reason ? '<div><span class="label">Outcome</span>' + esc(chosen.reason) + '</div>' : '') +
      (chosen.pr ? '<div class="row"><a class="btn primary" href="' + esc(chosen.pr.url) + '" target="_blank" rel="noreferrer">PR #' + chosen.pr.number + ' &#8599;</a>' +
        '<a class="btn" href="' + esc(chosen.pr.url) + '/checks" target="_blank" rel="noreferrer">Checks &#8599;</a></div>' : '') +
      '<div><span class="label">Run this item again</span>' + cmdBox(singleCmd) + '</div>' +
    '</div>';
}

function renderTraces() {
  const p = currentProject();
  if (!p) return;
  document.getElementById("tirion-tbody").innerHTML = p.tirionSessions.map((t) => {
    const open = S.expandedTirion.has(t.file);
    const mainRow = '<tr class="clickable ' + (open ? "selected" : "") + '" data-tirion-file="' + esc(t.file) + '">' +
      '<td><code>' + esc(t.file.slice(0, 34)) + '</code><div class="muted">' + esc(t.at.slice(11, 19)) + '</div></td>' +
      '<td><span class="badge ' + badgeTone(t.outcome) + '">' + esc(t.outcome) + '</span></td>' +
      '<td><code>' + esc(t.classification) + '</code></td>' +
      '<td>' + t.toolCalls + (t.denials ? ' <span class="badge err">' + t.denials + ' refused</span>' : '') + '</td>' +
      '<td>$' + t.costUsd.toFixed(3) + '</td>' +
      '<td class="reason">' + esc(t.excerpt || "(no output)") + '</td></tr>';
    const detailRow = open
      ? '<tr class="detail-row"><td colspan="6"><pre>' +
        esc(t.detail || "(empty)") + '</pre></td></tr>'
      : '';
    return mainRow + detailRow;
  }).join("") || '<tr><td colspan="6" class="empty">No Tirion sessions for this target yet.</td></tr>';

  document.getElementById("trace-cmd-slot").innerHTML = cmdBox(p.commands.traces);
  document.getElementById("omega-tbody").innerHTML = p.omegaTraces.map((tr) => {
    const inspectCmd = "omega trace get " + tr.traceId + " --trace-file " + p.stateDir + "/omega-traces.json";
    return '<tr><td><code>' + esc(tr.traceId.slice(0, 26)) + '</code></td>' +
      '<td>' + esc(tr.name) + '<div class="muted">' + esc(tr.kinds.join(", ")) + '</div></td>' +
      '<td>' + tr.events + '</td>' +
      '<td>' + (tr.durationMs / 1000).toFixed(1) + 's</td>' +
      '<td><span class="badge ' + (tr.hasError ? "err" : "ok") + '">' + (tr.hasError ? "error" : "ok") + '</span></td>' +
      '<td>' + cmdBox(inspectCmd) + '</td></tr>';
  }).join("") || '<tr><td colspan="6" class="empty">No Omega traces yet. New runs write to <code>' + esc(p.stateDir) + '/omega-traces.json</code>.</td></tr>';
}

function renderLogs() {
  const p = currentProject();
  if (!p) return;
  const kinds = ["all", "STEP", "START", "PARK", "RETRY", "RESUME", "END"];
  document.getElementById("log-pills").innerHTML = kinds.map((k) =>
    '<button type="button" class="pill ' + (S.logKind === k ? "active" : "") + '" data-log-kind="' + k + '">' + k + '</button>'
  ).join("");

  const q = S.logQuery.trim().toLowerCase();
  const chronological = [...p.recentEvents].reverse().filter((e) => {
    if (S.logKind !== "all" && e.kind !== S.logKind) return false;
    if (!q) return true;
    return [e.kind, e.step, e.item?.pkg, e.message].join(" ").toLowerCase().includes(q);
  });
  const box = document.getElementById("console-box");
  box.innerHTML = chronological.map((e) =>
    '<div class="log-line"><span class="log-ts">' + esc(e.at.slice(11, 19)) + '</span>' +
    '<span class="log-kind k-' + esc(e.kind) + '">' + esc(e.kind) + '</span> ' +
    (e.item ? '<span class="log-pkg">' + esc(e.item.pkg) + '</span> ' : '') +
    (e.step ? '<span class="log-step">[' + esc(e.step) + ']</span> ' : '') +
    esc(e.message) + '</div>'
  ).join("") || '<div class="empty">No matching log lines.</div>';
  if (S.followLogs) box.scrollTop = box.scrollHeight;
}

function renderReport() {
  const p = currentProject();
  if (!p) return;
  const url = STATIC
    ? BASE_PREFIX + "report/" + encodeURIComponent(p.configFile) + ".html"
    : "/report/" + encodeURIComponent(p.configFile);
  document.getElementById("open-report-link").href = url;
  const holder = document.getElementById("report-holder");
  if (!p.hasReport) {
    S.loadedReportKey = null;
    holder.innerHTML = '<div class="empty">No morning report for <code>' + esc(p.repo) + '</code> yet. Run <code>NIGHTSHIFT_CONFIG=' + esc(p.configFile) + ' npm run nightshift -- report</code> to write one now.</div>';
    return;
  }
  const key = p.configFile + ":" + (p.nightDate || "");
  if (S.loadedReportKey !== key) {
    S.loadedReportKey = key;
    holder.innerHTML = '<iframe class="report-frame" src="' + url + '" title="Morning report"></iframe>';
  }
}

function render() {
  if (!S.data) return;
  if (!S.selectedConfig && S.data.projects.length) {
    const params = typeof location !== "undefined" ? new URLSearchParams(location.search) : null;
    const wanted = (params?.get("project") || "").toLowerCase();
    const matched = wanted
      ? S.data.projects.find((p) => p.configFile.toLowerCase().includes(wanted) || p.repo.toLowerCase().includes(wanted))
      : null;
    const running = S.data.projects.find((p) => p.status === "running");
    const richest = STATIC
      ? [...S.data.projects].sort((a, b) => b.counts.queued - a.counts.queued)[0]
      : null;
    S.selectedConfig = (matched || running || richest || S.data.projects[0]).configFile;
    const wantedView = params?.get("view");
    if (wantedView && ["pipeline", "crew", "traces", "logs", "report"].includes(wantedView)) {
      S.view = wantedView;
    }
  }
  renderSidebar();
  const p = currentProject();
  if (!p) return;
  renderHeader(p);
  if (S.view === "pipeline") { renderSpotlightAndKpis(p); renderQueue(); }
  else if (S.view === "crew") renderCrew(p);
  else if (S.view === "traces") renderTraces();
  else if (S.view === "logs") renderLogs();
  else if (S.view === "report") renderReport();
}

function applySnapshot(snap) {
  S.data = snap;
  const pill = document.getElementById("live-pill");
  pill.className = "badge ok";
  const prefix = S.view === "crew" && S.crewMode === "replay" ? "replay · " : (STATIC ? "snapshot · " : "live ");
  pill.textContent = prefix + (STATIC ? String(snap.generatedAt).slice(0, 10) : new Date(snap.generatedAt).toLocaleTimeString());
  if (!(S.view === "crew" && S.crewMode === "replay")) {
    render();
  } else {
    renderSidebar();
  }
}

async function pollNow() {
  try {
    const res = await fetch(STATIC ? BASE_PREFIX + "api/dashboard.json" : "/api/dashboard");
    applySnapshot(await res.json());
  } catch {
    if (!S.sseConnected) {
      const pill = document.getElementById("live-pill");
      pill.className = "badge err";
      pill.textContent = "offline";
    }
  }
}

function connectLiveStream() {
  if (typeof EventSource === "undefined") return;
  const es = new EventSource("/api/dashboard/stream");
  es.onopen = () => { S.sseConnected = true; };
  es.onmessage = (ev) => {
    try {
      applySnapshot(JSON.parse(ev.data));
    } catch {
      // ignore malformed frame
    }
  };
  es.onerror = () => { S.sseConnected = false; };
}

pollNow();
if (!STATIC) {
  connectLiveStream();
  setInterval(() => { if (!S.sseConnected) pollNow(); }, 2000);
}
</script>
</body>
</html>`;
}

export interface RunningDashboard {
  server: Server;
  port: number;
  url: string;
  close: () => Promise<void>;
}

export function startDashboardServer(options: {
  cwd?: string;
  env?: Env;
  host?: string;
  port?: number;
  alive?: (pid: number) => boolean;
  streamIntervalMs?: number;
  defaultView?: "pipeline" | "crew";
} = {}): Promise<RunningDashboard> {
  const {
    cwd = ".",
    env = process.env,
    host = "127.0.0.1",
    port = 4173,
    alive,
    streamIntervalMs = 1500,
    defaultView = "pipeline"
  } = options;
  const farmOpts = { cwd, env, ...(alive ? { alive } : {}) };
  const sseTimers = new Set<ReturnType<typeof setInterval>>();

  const streamSse = (req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse, build: () => unknown) => {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-store",
      Connection: "keep-alive"
    });
    const push = () => res.write(`data: ${JSON.stringify(build())}\n\n`);
    push();
    const timer = setInterval(push, streamIntervalMs);
    sseTimers.add(timer);
    req.on("close", () => {
      clearInterval(timer);
      sseTimers.delete(timer);
    });
  };

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", `http://${host}`);
    if (url.pathname === "/api/dashboard") {
      const payload = JSON.stringify(buildDashboardSnapshot(farmOpts));
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(payload);
      return;
    }
    if (url.pathname === "/api/dashboard/stream") {
      streamSse(req, res, () => buildDashboardSnapshot(farmOpts));
      return;
    }
    if (url.pathname === "/api/farm") {
      const payload = JSON.stringify(buildFarmSnapshot(farmOpts));
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(payload);
      return;
    }
    if (url.pathname === "/api/farm/stream") {
      streamSse(req, res, () => buildFarmSnapshot(farmOpts));
      return;
    }
    if (url.pathname.startsWith("/report/")) {
      const configName = basename(decodeURIComponent(url.pathname.slice("/report/".length)));
      const snap = buildDashboardSnapshot(farmOpts).projects.find((p) => p.configFile === configName);
      const reportFile = snap?.nightDate ? join(cwd, snap.runsDir, snap.nightDate, "morning-report.html") : undefined;
      if (reportFile && existsSync(reportFile)) {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        res.end(readFileSync(reportFile, "utf8"));
        return;
      }
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Morning report has not been written for this target yet.");
      return;
    }
    const view = url.pathname === "/crew" || url.pathname === "/farm" ? "crew" : defaultView;
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end(dashboardHtml(view));
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      const address = server.address();
      const actualPort = typeof address === "object" && address ? address.port : port;
      resolve({
        server,
        port: actualPort,
        url: `http://${host}:${actualPort}`,
        close: () =>
          new Promise<void>((done) => {
            for (const timer of sseTimers) clearInterval(timer);
            sseTimers.clear();
            server.close(() => done());
          })
      });
    });
  });
}
