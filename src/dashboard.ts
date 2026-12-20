import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { basename, dirname, join } from "node:path";
import type { SpendEntry } from "./budget.js";
import { loadConfig, runsDirFor, stateDirFor, type Env } from "./config.js";
import type { Queue } from "./queue.js";
import { isAlive, type Night } from "./state/night.js";
import { readEvents, redact, secretsFrom, type LogEvent } from "./tools/log.js";
import { STEPS, type ItemState } from "./workflows/item.js";
import { savedState } from "./workflows/night.js";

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

export function discoverConfigs(cwd: string): string[] {
  if (!existsSync(cwd)) return [];
  const names = readdirSync(cwd).filter((n) => /^nightshift(?:\..+)?\.config\.json$/.test(n));
  return names.sort((a, b) => (a === "nightshift.config.json" ? -1 : b === "nightshift.config.json" ? 1 : a.localeCompare(b)));
}

export function buildDashboardSnapshot(options: {
  cwd?: string;
  env?: Env;
  alive?: (pid: number) => boolean;
} = {}): DashboardSnapshot {
  const { cwd = ".", env = process.env, alive = isAlive } = options;
  const secrets = secretsFrom(env);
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

    projects.push({
      configFile: basename(name),
      repo: cfg.target.repo,
      baseBranch: cfg.target.baseBranch,
      sonarProjectKey: cfg.target.sonarProjectKey,
      runsDir: relRuns,
      stateDir: relState,
      capNightUsd: cfg.budgets.maxNightUsd,
      capItemUsd: cfg.budgets.maxItemUsd,
      nightDate: night?.date,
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
      }
    });
  }

  return {
    generatedAt: new Date().toISOString(),
    workflowSteps: STEPS,
    futureAgi: describeFutureAgi(env, cwd),
    projects
  };
}

export function dashboardHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Night Shift · Omega &amp; Future AGI Mission Control</title>
<style>
  :root{
    color-scheme:dark;
    --bg:#090c12;--bg-elev:#0f141e;--panel:#131926;--panel-hover:#182032;
    --border:#222c3f;--border-strong:#31405c;
    --text:#e6edf7;--muted:#8b9ab3;--subtle:#5d6c87;
    --blue:#4f8cff;--green:#2dd4bf;--emerald:#34d399;--amber:#f59e0b;--red:#f87171;--violet:#a78bfa;
    --mono:ui-monospace,SFMono-Regular,"JetBrains Mono",Menlo,Consolas,monospace;
    --sans:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;
  }
  *{box-sizing:border-box}
  body{margin:0;font:13.5px/1.5 var(--sans);background:var(--bg);color:var(--text);min-height:100vh;display:flex;flex-direction:column}
  a{color:var(--blue);text-decoration:none}a:hover{text-decoration:underline}
  code,pre{font-family:var(--mono);font-size:12px}
  button{font:inherit;cursor:pointer}

  .topbar{display:flex;align-items:center;justify-content:space-between;gap:1rem;padding:.75rem 1.25rem;background:var(--bg-elev);border-bottom:1px solid var(--border)}
  .brand{display:flex;align-items:center;gap:.65rem;font-weight:700;font-size:.98rem;letter-spacing:-.01em}
  .brand-mark{width:10px;height:10px;border-radius:50%;background:var(--emerald);box-shadow:0 0 10px var(--emerald)}
  .top-actions{display:flex;align-items:center;gap:.5rem;flex-wrap:wrap}
  .kbd{font:11px/1.4 var(--mono);padding:1px 6px;border-radius:4px;border:1px solid var(--border-strong);background:#0c1018;color:var(--muted)}

  .layout{display:grid;grid-template-columns:285px minmax(0,1fr);flex:1;min-height:0}
  @media(max-width:960px){.layout{grid-template-columns:1fr}}
  .sidebar{background:var(--bg-elev);border-right:1px solid var(--border);padding:1rem;display:flex;flex-direction:column;gap:1rem}
  .side-label{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--subtle);margin:0 0 .45rem}
  .repo-btn{width:100%;text-align:left;background:var(--panel);border:1px solid var(--border);border-radius:8px;padding:.65rem .75rem;color:var(--text);margin-bottom:.45rem;transition:border-color .15s,background .15s}
  .repo-btn:hover{background:var(--panel-hover)}
  .repo-btn.active{border-color:var(--blue);background:#142038;box-shadow:inset 2px 0 0 var(--blue)}
  .repo-row{display:flex;align-items:center;justify-content:space-between;gap:.4rem;font-weight:600;font-size:.86rem}
  .repo-sub{display:flex;justify-content:space-between;font-size:11.5px;color:var(--muted);margin-top:.3rem}
  .mini-bar{height:4px;border-radius:99px;background:#1c2536;overflow:hidden;margin-top:.4rem;display:flex}
  .mini-bar > i{display:block;height:100%}

  .dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--subtle);margin-right:6px;vertical-align:middle}
  .dot.running{background:var(--emerald);box-shadow:0 0 8px var(--emerald);animation:pulse 1.6s infinite}
  .dot.finished{background:var(--blue)}
  .dot.interrupted{background:var(--amber)}
  @keyframes pulse{0%,100%{opacity:1}50%{opacity:.38}}

  .badge{display:inline-flex;align-items:center;gap:4px;font-size:11.5px;font-weight:600;padding:1px 8px;border-radius:999px;border:1px solid var(--border);background:#182030;color:#cbd5e1;white-space:nowrap}
  .badge.ok{border-color:#1c5e4a;background:#0c2921;color:var(--emerald)}
  .badge.warn{border-color:#704f12;background:#291d08;color:var(--amber)}
  .badge.err{border-color:#6e2228;background:#2a1014;color:var(--red)}
  .badge.violet{border-color:#4c3585;background:#1e1538;color:var(--violet)}

  .btn{display:inline-flex;align-items:center;gap:.35rem;padding:.34rem .7rem;border-radius:6px;border:1px solid var(--border-strong);background:var(--panel);color:var(--text);font-size:12.5px;font-weight:500;text-decoration:none}
  .btn:hover{background:var(--panel-hover);text-decoration:none}
  .btn.primary{background:#1d4ed8;border-color:#3b82f6;color:#fff}
  .btn.primary:hover{background:#2563eb}
  .cmd-box{display:flex;align-items:center;justify-content:space-between;gap:.4rem;background:#0a0d14;border:1px solid var(--border);border-radius:6px;padding:.35rem .55rem;margin-top:.35rem}
  .cmd-box code{color:#cbd5e1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .copy-btn{padding:2px 7px;font-size:11px;border-radius:4px;border:1px solid var(--border-strong);background:var(--panel);color:var(--muted)}
  .copy-btn:hover{color:#fff;border-color:var(--blue)}

  .workspace{padding:1.15rem 1.4rem;overflow-y:auto;display:flex;flex-direction:column;gap:1rem}
  .proj-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.75rem;padding-bottom:.85rem;border-bottom:1px solid var(--border)}
  .proj-title{font-size:1.15rem;font-weight:700;display:flex;align-items:center;gap:.55rem;flex-wrap:wrap}
  .proj-meta{font-size:12px;color:var(--muted);margin-top:.2rem}

  .subnav{display:flex;gap:.35rem;border-bottom:1px solid var(--border);padding-bottom:.5rem;flex-wrap:wrap}
  .subtab{padding:.42rem .85rem;border-radius:6px;border:1px solid transparent;background:transparent;color:var(--muted);font-weight:600;font-size:13px}
  .subtab:hover{color:var(--text);background:var(--panel)}
  .subtab.active{background:#16233b;border-color:#2b4470;color:#fff}

  .card{background:var(--panel);border:1px solid var(--border);border-radius:10px;padding:.9rem 1.05rem}
  .card-head{display:flex;align-items:center;justify-content:space-between;gap:.6rem;flex-wrap:wrap;margin-bottom:.65rem}
  .card-title{margin:0;font-size:.86rem;font-weight:600;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}

  .stepper{display:grid;grid-template-columns:repeat(8,minmax(92px,1fr));gap:.45rem;overflow-x:auto;padding-bottom:2px}
  .stage{border:1px solid var(--border);background:#0c111a;border-radius:7px;padding:.45rem .55rem;font-size:12px}
  .stage .s-num{font-size:10.5px;color:var(--subtle);font-family:var(--mono)}
  .stage .s-name{font-weight:700;margin-top:1px;color:var(--muted)}
  .stage.done{border-color:#1a5c48;background:#0b241d}.stage.done .s-name{color:var(--emerald)}
  .stage.active{border-color:var(--amber);background:#281d08;box-shadow:0 0 0 1px rgba(245,158,11,.25)}.stage.active .s-name{color:var(--amber)}

  .kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:.7rem}
  .kpi{background:var(--panel);border:1px solid var(--border);border-radius:9px;padding:.75rem .9rem}
  .kpi span{display:block;font-size:11.5px;color:var(--muted)}
  .kpi b{display:block;font-size:1.55rem;font-weight:700;margin:.15rem 0;letter-spacing:-.02em}
  .kpi small{display:block;font-size:11px;color:var(--subtle)}
  .budget-meter{height:6px;border-radius:99px;background:#1b2334;overflow:hidden;display:flex;margin-top:.35rem}

  .toolbar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.6rem;margin-bottom:.65rem}
  .pills{display:flex;flex-wrap:wrap;gap:.3rem}
  .pill{padding:.25rem .62rem;border-radius:999px;border:1px solid var(--border);background:#0e131d;color:var(--muted);font-size:12px;font-weight:600}
  .pill.active{border-color:var(--blue);background:#162540;color:#fff}
  .search{background:#0b0f17;border:1px solid var(--border-strong);border-radius:6px;padding:.34rem .65rem;color:var(--text);min-width:220px;font-size:12.5px}
  .search:focus{outline:none;border-color:var(--blue)}

  .split-pane{display:grid;grid-template-columns:minmax(0,1fr) 360px;gap:.9rem;align-items:start}
  .split-pane.closed{grid-template-columns:minmax(0,1fr)}
  @media(max-width:1180px){.split-pane{grid-template-columns:1fr}}

  table{width:100%;border-collapse:collapse;font-size:12.8px}
  th{text-align:left;padding:.48rem .55rem;color:var(--muted);font-weight:600;font-size:11.5px;text-transform:uppercase;letter-spacing:.04em;border-bottom:1px solid var(--border)}
  td{padding:.52rem .55rem;border-bottom:1px solid #192131;vertical-align:top}
  tbody tr.clickable{cursor:pointer}
  tbody tr.clickable:hover{background:var(--panel-hover)}
  tbody tr.selected{background:#17253f}

  .console{background:#070a0f;border:1px solid var(--border);border-radius:8px;padding:.65rem .8rem;max-height:30rem;overflow-y:auto;font-family:var(--mono);font-size:12px;line-height:1.6}
  .log-line{padding:2px 0;border-bottom:1px dashed #131a26;word-break:break-word}
  .log-ts{color:var(--subtle);margin-right:.5rem}
  .log-kind{display:inline-block;min-width:58px;font-weight:700}
  .k-START,.k-RESUME{color:var(--blue)}.k-PARK{color:var(--amber)}.k-RETRY{color:var(--violet)}.k-END{color:var(--emerald)}

  .report-frame{width:100%;height:74vh;border:1px solid var(--border);border-radius:10px;background:#10131a}
  .toast{position:fixed;bottom:18px;right:18px;background:#1e293b;border:1px solid var(--blue);color:#fff;padding:.45rem .85rem;border-radius:7px;font-size:12.5px;opacity:0;pointer-events:none;transition:opacity .18s}
  .toast.show{opacity:1}
  .hidden{display:none!important}
</style>
</head>
<body>
<header class="topbar">
  <div class="brand">
    <span class="brand-mark"></span>
    <span>Night Shift &middot; Omega &amp; Future AGI Mission Control</span>
    <span id="live-pill" class="badge ok">Connecting&hellip;</span>
  </div>
  <div class="top-actions">
    <span style="color:var(--muted);font-size:12px"><span class="kbd">/</span> Search &middot; <span class="kbd">1-4</span> Views &middot; <span class="kbd">Esc</span> Close</span>
    <button class="btn" id="refresh-btn" type="button">Refresh</button>
    <a class="btn" href="https://app.futureagi.com" target="_blank" rel="noreferrer">Future AGI Cloud &#8599;</a>
    <a class="btn" href="https://sonarcloud.io/organizations/tirthnandha/projects" target="_blank" rel="noreferrer">SonarQube Cloud &#8599;</a>
  </div>
</header>

<div class="layout">
  <aside class="sidebar">
    <div>
      <p class="side-label">Target Repositories</p>
      <div id="repo-list"></div>
    </div>
    <div id="platform-cards"></div>
    <div id="quick-cmds"></div>
  </aside>

  <section class="workspace">
    <div id="proj-header" class="proj-head"></div>

    <nav class="subnav" aria-label="Workspace views">
      <button type="button" class="subtab active" data-view="pipeline">1 &middot; Pipeline &amp; Queue</button>
      <button type="button" class="subtab" data-view="traces">2 &middot; Omega Traces &amp; Tirion</button>
      <button type="button" class="subtab" data-view="logs">3 &middot; Live Console</button>
      <button type="button" class="subtab" data-view="report">4 &middot; Morning Report</button>
    </nav>

    <!-- VIEW 1: PIPELINE & QUEUE -->
    <div id="view-pipeline">
      <div id="spotlight" class="card" style="margin-bottom:.85rem"></div>
      <div id="kpis" class="kpis" style="margin-bottom:.9rem"></div>

      <div id="queue-split" class="split-pane closed">
        <div class="card">
          <div class="toolbar">
            <div id="status-pills" class="pills"></div>
            <input id="pkg-search" class="search" type="search" placeholder="Filter package, PR #, or reason (/)" autocomplete="off">
          </div>
          <div style="overflow-x:auto;max-height:28rem;overflow-y:auto">
            <table>
              <thead><tr><th>Package</th><th>Version</th><th>State</th><th>PR</th><th>CI / Sonar</th><th>Summary / Reason</th></tr></thead>
              <tbody id="queue-tbody"></tbody>
            </table>
          </div>
        </div>
        <div id="inspector" class="card hidden"></div>
      </div>
    </div>

    <!-- VIEW 2: OMEGA TRACES & TIRION SESSIONS -->
    <div id="view-traces" class="hidden">
      <div class="card" style="margin-bottom:.9rem">
        <div class="card-head">
          <h3 class="card-title">Headless Tirion Coding Sessions (Supervised by Omega SubagentSupervisor)</h3>
          <span class="badge violet">Model: gemini-4-neon</span>
        </div>
        <p style="margin:0 0 .6rem;font-size:12px;color:var(--muted)">Click any session row to expand or collapse its full redacted output/error. Expanded rows stay open across live updates.</p>
        <div style="overflow-x:auto">
          <table>
            <thead><tr><th>Session File</th><th>Outcome</th><th>Class</th><th>Tools</th><th>Cost</th><th>Summary</th></tr></thead>
            <tbody id="tirion-tbody"></tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <h3 class="card-title">Omega Runtime Trace Runs (<code>omega-traces.json</code> / Future AGI traceAI)</h3>
          <span id="trace-cmd-slot"></span>
        </div>
        <div style="overflow-x:auto">
          <table>
            <thead><tr><th>Trace ID</th><th>Agent / Workflow</th><th>Spans</th><th>Duration</th><th>Status</th><th>Inspect Command</th></tr></thead>
            <tbody id="omega-tbody"></tbody>
          </table>
        </div>
      </div>
    </div>

    <!-- VIEW 3: LIVE CONSOLE -->
    <div id="view-logs" class="hidden">
      <div class="card">
        <div class="toolbar">
          <div id="log-pills" class="pills"></div>
          <div style="display:flex;gap:.45rem;align-items:center;flex-wrap:wrap">
            <input id="log-search" class="search" type="search" placeholder="Search log lines&hellip;" autocomplete="off">
            <button type="button" class="btn" id="follow-btn">Follow: ON</button>
            <button type="button" class="btn" id="copy-logs-btn">Copy visible</button>
          </div>
        </div>
        <div id="console-box" class="console"></div>
      </div>
    </div>

    <!-- VIEW 4: EMBEDDED MORNING REPORT -->
    <div id="view-report" class="hidden">
      <div class="card">
        <div class="card-head">
          <h3 class="card-title">3-Tier Hollywood Morning Report Preview</h3>
          <div style="display:flex;gap:.45rem">
            <button type="button" class="btn" id="reload-report-btn">Reload Report</button>
            <a id="open-report-link" class="btn primary" href="#" target="_blank" rel="noreferrer">Open Full Report Tab &#8599;</a>
          </div>
        </div>
        <div id="report-holder"></div>
      </div>
    </div>
  </section>
</div>

<div id="toast" class="toast">Copied to clipboard</div>

<script>
const S = {
  data: null,
  selectedConfig: null,
  view: "pipeline",
  statusFilter: "all",
  pkgQuery: "",
  selectedItemId: null,
  expandedTirion: new Set(),
  logKind: "all",
  logQuery: "",
  followLogs: true,
  loadedReportKey: null
};

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const badgeTone = (s) => (s === "ready" || s === "running" || s === "completed" || s === "OK" || s === "success") ? "ok" : (s === "needs_human" || s === "interrupted") ? "warn" : (s === "parked" || s === "failed" || s === "ERROR" || s === "failure") ? "err" : "";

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
  }
});

function setView(v) {
  S.view = v;
  document.querySelectorAll(".subtab").forEach((b) => b.classList.toggle("active", b.getAttribute("data-view") === v));
  ["pipeline", "traces", "logs", "report"].forEach((name) => {
    document.getElementById("view-" + name).classList.toggle("hidden", name !== v);
  });
  render();
}

document.getElementById("pkg-search").addEventListener("input", (e) => { S.pkgQuery = e.target.value; renderQueue(); });
document.getElementById("log-search").addEventListener("input", (e) => { S.logQuery = e.target.value; renderLogs(); });
document.getElementById("refresh-btn").addEventListener("click", () => pollNow());
document.getElementById("follow-btn").addEventListener("click", () => {
  S.followLogs = !S.followLogs;
  document.getElementById("follow-btn").textContent = "Follow: " + (S.followLogs ? "ON" : "PAUSED");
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
  if (e.key === "/") { e.preventDefault(); document.getElementById(S.view === "logs" ? "log-search" : "pkg-search").focus(); }
  else if (e.key === "1") setView("pipeline");
  else if (e.key === "2") setView("traces");
  else if (e.key === "3") setView("logs");
  else if (e.key === "4") setView("report");
  else if (e.key === "Escape" && S.selectedItemId) { S.selectedItemId = null; renderQueue(); }
});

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
      '<div class="repo-row"><span><i class="dot ' + esc(p.status) + '"></i>' + esc(p.repo.split("/")[1] || p.repo) + '</span>' +
      '<span class="badge ' + badgeTone(p.status) + '">' + esc(p.status) + '</span></div>' +
      '<div class="repo-sub"><span>' + doneCount + '/' + p.counts.queued + ' items</span><span>$' + p.spend.totalUsd.toFixed(2) + '</span></div>' +
      '<div class="mini-bar"><i style="width:' + wReady + '%;background:var(--emerald)"></i><i style="width:' + wNeeds + '%;background:var(--amber)"></i><i style="width:' + wPark + '%;background:var(--red)"></i></div>' +
    '</button>';
  }).join("");

  const fiState = fi.cloudEnabled
    ? '<span class="badge ok">Cloud Live</span>'
    : fi.misconfigured ? '<span class="badge err">Missing Key Pair</span>' : '<span class="badge warn">Local Only</span>';
  document.getElementById("platform-cards").innerHTML =
    '<p class="side-label">Omega &amp; Future AGI</p>' +
    '<div class="card" style="padding:.7rem .8rem;margin-bottom:.55rem">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:.3rem"><strong style="font-size:12.5px">Future AGI Observe</strong>' + fiState + '</div>' +
      '<div style="font-size:11.5px;color:var(--muted)">Project: <code>' + esc(fi.projectName) + '</code><br>Mode: <code>' + (fi.captureContent ? "full-content" : "metadata") + '</code></div>' +
    '</div>' +
    '<div class="card" style="padding:.7rem .8rem">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:.25rem"><strong style="font-size:12.5px">Official Omega Studio</strong>' +
      '<span class="badge ' + (fi.studioReady ? "ok" : "") + '">' + (fi.studioReady ? "5 entries" : "off") + '</span></div>' +
      cmdBox("npm run studio") +
    '</div>';

  const p = currentProject();
  if (p) {
    document.getElementById("quick-cmds").innerHTML =
      '<p class="side-label">Developer CLI (' + esc(p.repo.split("/")[1]) + ')</p>' +
      cmdBox(p.commands.startNight) +
      cmdBox(p.commands.preflight) +
      cmdBox(p.commands.traces);
  }
}

function renderHeader(p) {
  document.getElementById("proj-header").innerHTML =
    '<div><div class="proj-title"><span>' + esc(p.repo) + '</span>' +
      '<span class="badge ' + badgeTone(p.status) + '">' + esc(p.status) + (p.pid ? " &middot; PID " + p.pid : "") + '</span>' +
      '<span class="badge">base: ' + esc(p.baseBranch) + '</span></div>' +
      '<div class="proj-meta">Config: <code>' + esc(p.configFile) + '</code> &middot; Logs: <code>' + esc(p.runsDir) + '/</code> &middot; State: <code>' + esc(p.stateDir) + '/</code></div></div>' +
    '<div style="display:flex;gap:.45rem;flex-wrap:wrap">' +
      '<a class="btn" href="https://github.com/' + esc(p.repo) + '/pulls" target="_blank" rel="noreferrer">GitHub PRs &#8599;</a>' +
      '<a class="btn" href="https://sonarcloud.io/project/overview?id=' + encodeURIComponent(p.sonarProjectKey) + '" target="_blank" rel="noreferrer">SonarQube Gate &#8599;</a>' +
      (p.hasReport ? '<button type="button" class="btn primary" data-view="report">View Morning Report</button>' : '') +
    '</div>';
}

function renderSpotlightAndKpis(p) {
  const steps = S.data.workflowSteps;
  const doneSet = new Set(p.activeItem?.done || []);
  const activeStep = p.activeItem ? steps.find((s) => !doneSet.has(s)) : null;
  const stepper = steps.map((s, idx) => {
    const cls = p.activeItem ? (doneSet.has(s) ? "done" : s === activeStep ? "active" : "") : (p.status === "finished" ? "done" : "");
    const mark = cls === "done" ? "&#10003; " : cls === "active" ? "&#9679; " : "";
    return '<div class="stage ' + cls + '"><div class="s-num">0' + (idx + 1) + '</div><div class="s-name">' + mark + esc(s) + '</div></div>';
  }).join("");

  const head = p.activeItem
    ? '<div class="card-head"><div><span class="badge ok">EXECUTING NOW</span> <strong style="margin-left:.4rem">' +
      esc(p.activeItem.name) + '</strong> <code>' + esc(p.activeItem.from + " -> " + p.activeItem.to) + '</code>' +
      (p.activeItem.pr ? ' &middot; <a href="' + esc(p.activeItem.pr.url) + '" target="_blank">PR #' + p.activeItem.pr.number + ' &#8599;</a>' : '') +
      '</div><span style="font-size:12px;color:var(--amber)">Current step: <code>' + esc(activeStep || "finishing") + '</code></span></div>'
    : '<div class="card-head"><h3 class="card-title">8-Step Omega Item Workflow Pipeline</h3>' +
      '<span style="font-size:12px;color:var(--muted)">Idle (' + esc(p.status) + ') &mdash; copy start command from sidebar to run</span></div>';
  document.getElementById("spotlight").innerHTML = head + '<div class="stepper">' + stepper + '</div>';

  const cap = Math.max(0.01, p.capNightUsd);
  const wAgent = Math.min(100, (p.spend.agentUsd / cap) * 100);
  const wTirion = Math.min(100 - wAgent, (p.spend.tirionUsd / cap) * 100);
  const doneCount = p.counts.ready + p.counts.needsHuman + p.counts.parked;

  document.getElementById("kpis").innerHTML =
    '<div class="kpi"><span>Ready to Merge</span><b style="color:var(--emerald)">' + p.counts.ready + '</b><small>CI + SonarQube OK</small></div>' +
    '<div class="kpi"><span>Needs Human Review</span><b style="color:var(--amber)">' + p.counts.needsHuman + '</b><small>Draft PRs held safely</small></div>' +
    '<div class="kpi"><span>Parked / Rolled Back</span><b style="color:var(--red)">' + p.counts.parked + '</b><small>Worktree restored clean</small></div>' +
    '<div class="kpi"><span>Queue Progress</span><b>' + doneCount + ' / ' + p.counts.queued + '</b><small>' + p.counts.parkedQueue + ' major/runtime deferred</small></div>' +
    '<div class="kpi"><span>Spend vs. $' + p.capNightUsd.toFixed(0) + ' Cap</span><b>$' + p.spend.totalUsd.toFixed(2) + '</b>' +
      '<div class="budget-meter"><i style="width:' + wAgent + '%;background:var(--violet)"></i><i style="width:' + wTirion + '%;background:var(--blue)"></i></div>' +
      '<small>Omega $' + p.spend.agentUsd.toFixed(2) + ' &middot; Tirion $' + p.spend.tirionUsd.toFixed(2) + '</small></div>' +
    '<div class="kpi"><span>Agent Telemetry</span><b>' + p.spend.tirionRuns + ' / ' + p.omegaTraceEvents + '</b><small>Tirion runs / Omega trace events</small></div>';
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
  const labels = [["all", "All"], ["ready", "Ready"], ["needs_human", "Needs You"], ["parked", "Parked"], ["running", "Running / Queued"]];
  document.getElementById("status-pills").innerHTML = labels.map(([k, label]) =>
    '<button type="button" class="pill ' + (S.statusFilter === k ? "active" : "") + '" data-status-filter="' + k + '">' +
    label + ' (' + counts[k] + ')</button>'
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
      '<td><strong><code>' + esc(it.name) + '</code></strong></td>' +
      '<td><code>' + esc(it.from + " -> " + it.to) + '</code></td>' +
      '<td><span class="badge ' + badgeTone(it.status) + '">' + esc(it.status) + '</span></td>' +
      '<td>' + (it.pr ? '<a href="' + esc(it.pr.url) + '" target="_blank" onclick="event.stopPropagation()">#' + it.pr.number + ' &#8599;</a>' : '-') + '</td>' +
      '<td>' + (it.ci ? '<span class="badge ' + badgeTone(it.ci) + '">' + esc(it.ci) + '</span> ' : '') +
        (it.gate ? '<span class="badge ' + badgeTone(it.gate.status) + '">Sonar ' + esc(it.gate.status) + '</span>' : '') +
        (!it.ci && !it.gate ? '<span style="color:var(--subtle)">-</span>' : '') + '</td>' +
      '<td style="color:var(--muted)">' + esc((it.reason || it.tests?.summary || "").slice(0, 88)) + '</td>' +
    '</tr>'
  ).join("") || '<tr><td colspan="6" style="color:var(--muted);padding:1rem">No matching queue items. Run <code>' + esc(p.commands.plan) + '</code> to build the queue.</td></tr>';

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
    '<div class="card-head"><strong><code>' + esc(chosen.name) + '</code> Inspector</strong>' +
    '<button type="button" class="copy-btn" onclick="S.selectedItemId=null;renderQueue()">Close &#10005;</button></div>' +
    '<div style="display:flex;gap:.4rem;flex-wrap:wrap;margin-bottom:.65rem">' +
      '<span class="badge ' + badgeTone(chosen.status) + '">' + esc(chosen.status) + '</span>' +
      '<span class="badge">' + esc(chosen.from + " -> " + chosen.to) + '</span>' +
      (chosen.fixAttempts ? '<span class="badge violet">Tirion tries: ' + chosen.fixAttempts + '</span>' : '') +
      (chosen.ciFixed ? '<span class="badge ok">CI Repaired</span>' : '') +
    '</div>' +
    '<div style="font-size:12.5px;display:grid;gap:.55rem">' +
      '<div><strong style="color:var(--muted)">Completed steps:</strong><br><code>' + esc((chosen.done || []).join(" -> ") || "none yet") + '</code></div>' +
      (chosen.triage ? '<div><strong style="color:var(--muted)">Reachability Triage:</strong><br>' + esc(chosen.triage) + '</div>' : '') +
      (chosen.tests ? '<div><strong style="color:var(--muted)">Tests vs. Baseline:</strong><br>' + esc(chosen.tests.summary) + '</div>' : '') +
      (chosen.reason ? '<div><strong style="color:var(--muted)">Outcome / Reason:</strong><br>' + esc(chosen.reason) + '</div>' : '') +
      (chosen.pr ? '<div style="display:flex;gap:.45rem"><a class="btn primary" href="' + esc(chosen.pr.url) + '" target="_blank">Open PR #' + chosen.pr.number + ' &#8599;</a>' +
        '<a class="btn" href="' + esc(chosen.pr.url) + '/checks" target="_blank">View Checks &#8599;</a></div>' : '') +
      '<div><strong style="color:var(--muted)">Run / Retry This Item Manually:</strong>' + cmdBox(singleCmd) + '</div>' +
    '</div>';
}

function renderTraces() {
  const p = currentProject();
  if (!p) return;
  document.getElementById("tirion-tbody").innerHTML = p.tirionSessions.map((t) => {
    const open = S.expandedTirion.has(t.file);
    const mainRow = '<tr class="clickable ' + (open ? "selected" : "") + '" data-tirion-file="' + esc(t.file) + '">' +
      '<td><code>' + esc(t.file.slice(0, 34)) + '</code><div style="font-size:11px;color:var(--subtle)">' + esc(t.at.slice(11, 19)) + '</div></td>' +
      '<td><span class="badge ' + badgeTone(t.outcome) + '">' + esc(t.outcome) + '</span></td>' +
      '<td><code>' + esc(t.classification) + '</code></td>' +
      '<td>' + t.toolCalls + (t.denials ? ' <span class="badge err">' + t.denials + ' denied</span>' : '') + '</td>' +
      '<td>$' + t.costUsd.toFixed(3) + '</td>' +
      '<td style="color:var(--muted)">' + esc(t.excerpt || "(no output)") + '</td></tr>';
    const detailRow = open
      ? '<tr><td colspan="6" style="background:#0a0e16;padding:.7rem .9rem"><pre style="margin:0;white-space:pre-wrap;color:#cbd5e1">' +
        esc(t.detail || "(empty)") + '</pre></td></tr>'
      : '';
    return mainRow + detailRow;
  }).join("") || '<tr><td colspan="6" style="color:var(--muted);padding:.9rem">No headless Tirion sessions recorded for this target yet.</td></tr>';

  document.getElementById("trace-cmd-slot").innerHTML = cmdBox(p.commands.traces);
  document.getElementById("omega-tbody").innerHTML = p.omegaTraces.map((tr) => {
    const inspectCmd = "omega trace get " + tr.traceId + " --trace-file " + p.stateDir + "/omega-traces.json";
    return '<tr><td><code>' + esc(tr.traceId.slice(0, 26)) + '</code></td>' +
      '<td><strong>' + esc(tr.name) + '</strong><div style="font-size:11px;color:var(--subtle)">' + esc(tr.kinds.join(", ")) + '</div></td>' +
      '<td>' + tr.events + '</td>' +
      '<td>' + (tr.durationMs / 1000).toFixed(1) + 's</td>' +
      '<td><span class="badge ' + (tr.hasError ? "err" : "ok") + '">' + (tr.hasError ? "error" : "ok") + '</span></td>' +
      '<td>' + cmdBox(inspectCmd) + '</td></tr>';
  }).join("") || '<tr><td colspan="6" style="color:var(--muted);padding:.9rem">No Omega trace events recorded yet (new runs write to <code>' + esc(p.stateDir) + '/omega-traces.json</code>).</td></tr>';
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
    (e.item ? '<code style="color:#93c5fd">' + esc(e.item.pkg) + '</code> ' : '') +
    (e.step ? '<span style="color:var(--subtle)">[' + esc(e.step) + ']</span> ' : '') +
    esc(e.message) + '</div>'
  ).join("") || '<div style="color:var(--muted)">No matching log events.</div>';
  if (S.followLogs) box.scrollTop = box.scrollHeight;
}

function renderReport() {
  const p = currentProject();
  if (!p) return;
  const url = "/report/" + encodeURIComponent(p.configFile);
  document.getElementById("open-report-link").href = url;
  const holder = document.getElementById("report-holder");
  if (!p.hasReport) {
    S.loadedReportKey = null;
    holder.innerHTML = '<div style="padding:1.2rem;color:var(--muted)">Morning report has not been written for <code>' + esc(p.repo) + '</code> yet. Run <code>NIGHTSHIFT_CONFIG=' + esc(p.configFile) + ' npm run nightshift -- report</code> to build a preview now.</div>';
    return;
  }
  const key = p.configFile + ":" + (p.nightDate || "");
  if (S.loadedReportKey !== key) {
    S.loadedReportKey = key;
    holder.innerHTML = '<iframe class="report-frame" src="' + url + '" title="Morning Report"></iframe>';
  }
}

function render() {
  if (!S.data) return;
  if (!S.selectedConfig && S.data.projects.length) {
    const running = S.data.projects.find((p) => p.status === "running");
    S.selectedConfig = (running || S.data.projects[0]).configFile;
  }
  renderSidebar();
  const p = currentProject();
  if (!p) return;
  renderHeader(p);
  if (S.view === "pipeline") { renderSpotlightAndKpis(p); renderQueue(); }
  else if (S.view === "traces") renderTraces();
  else if (S.view === "logs") renderLogs();
  else if (S.view === "report") renderReport();
}

async function pollNow() {
  try {
    const res = await fetch("/api/dashboard");
    S.data = await res.json();
    const pill = document.getElementById("live-pill");
    pill.className = "badge ok";
    pill.textContent = "Live · " + new Date(S.data.generatedAt).toLocaleTimeString();
    render();
  } catch {
    const pill = document.getElementById("live-pill");
    pill.className = "badge err";
    pill.textContent = "Disconnected";
  }
}

pollNow();
setInterval(pollNow, 2000);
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
} = {}): Promise<RunningDashboard> {
  const { cwd = ".", env = process.env, host = "127.0.0.1", port = 4173 } = options;
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", `http://${host}`);
    if (url.pathname === "/api/dashboard") {
      const payload = JSON.stringify(buildDashboardSnapshot({ cwd, env }));
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(payload);
      return;
    }
    if (url.pathname.startsWith("/report/")) {
      const configName = basename(decodeURIComponent(url.pathname.slice("/report/".length)));
      const snap = buildDashboardSnapshot({ cwd, env }).projects.find((p) => p.configFile === configName);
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
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end(dashboardHtml());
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
        close: () => new Promise<void>((done) => server.close(() => done()))
      });
    });
  });
}
