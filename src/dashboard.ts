import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { basename, dirname, join } from "node:path";
import type { SpendEntry } from "./budget.js";
import { loadConfig, runsDirFor, stateDirFor, type Env } from "./config.js";
import type { Queue } from "./queue.js";
import { isAlive, type Night } from "./state/night.js";
import { readEvents, type LogEvent } from "./tools/log.js";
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
  toolCalls: number;
  costUsd: number;
  excerpt: string;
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
  activeItem: ItemState | undefined;
  items: ItemState[];
  tirionSessions: TirionSessionSummary[];
  recentEvents: LogEvent[];
  hasReport: boolean;
}

export interface DashboardSnapshot {
  generatedAt: string;
  workflowSteps: readonly string[];
  futureAgi: FutureAgiStatus;
  projects: ProjectDashboard[];
}

const DEFAULT_FI_PROJECT = "Vampires-Agents-NightShift";

/**
 * Sets Omega's default local trace file (`<stateDir>/omega-traces.json`) and Future AGI project
 * name when unset. When `FI_API_KEY` and `FI_SECRET_KEY` are present, `@future-agi/omega-core`
 * automatically streams `AGENT`, `LLM`, `TOOL` and `CHAIN` traceAI spans to Future AGI Cloud.
 */
/** Ensures `<stateDir>/omega-traces.json` exists as a valid JSON array so `omega trace list` never hits ENOENT. */
export function ensureTraceFile(traceFile: string): void {
  if (existsSync(traceFile)) return;
  mkdirSync(dirname(traceFile), { recursive: true });
  writeFileSync(traceFile, "[]\n");
}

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

function readTirionSessions(stateDir: string, limit = 10): TirionSessionSummary[] {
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
      tools?: { calls?: number };
      usage?: { session?: { estimated_usd_micros?: number } };
      final_text?: string;
      error?: string;
    }>(join(dir, name));
    const text = (raw?.final_text || raw?.error || "").replaceAll(/\s+/g, " ").trim().slice(0, 220);
    return {
      file: name,
      at: new Date(mtime).toISOString(),
      model: raw?.effective_model ?? "gemini-4-neon",
      outcome: raw?.outcome?.status ?? "unknown",
      toolCalls: raw?.tools?.calls ?? 0,
      costUsd: (raw?.usage?.session?.estimated_usd_micros ?? 0) / 1_000_000,
      excerpt: text
    };
  });
}

function countTraceEvents(stateDir: string): number {
  const file = join(stateDir, "omega-traces.json");
  const parsed = readJson<unknown[] | { events?: unknown[] }>(file);
  if (Array.isArray(parsed)) return parsed.length;
  return Array.isArray(parsed?.events) ? parsed.events.length : 0;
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
  const projects: ProjectDashboard[] = [];

  for (const name of discoverConfigs(cwd)) {
    const full = join(cwd, name);
    let cfg;
    try {
      cfg = loadConfig(full, env);
    } catch {
      continue;
    }
    const runsDir = join(cwd, runsDirFor(name, cfg.target.repo));
    const stateDir = join(cwd, stateDirFor(name, cfg.target.repo));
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
      (q) => savedState(stateDir, q.id) ?? ({ id: q.id, name: q.name, from: q.from, to: q.to, status: "running" } as ItemState)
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

    projects.push({
      configFile: basename(name),
      repo: cfg.target.repo,
      baseBranch: cfg.target.baseBranch,
      sonarProjectKey: cfg.target.sonarProjectKey,
      runsDir: runsDirFor(name, cfg.target.repo),
      stateDir: stateDirFor(name, cfg.target.repo),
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
      omegaTraceEvents: countTraceEvents(stateDir),
      activeItem,
      items: savedOnly.length > 0 ? items : [],
      tirionSessions: readTirionSessions(stateDir),
      recentEvents: events.slice(-25).reverse(),
      hasReport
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
<title>Night Shift · Omega & Future AGI Mission Control</title>
<style>
  :root{color-scheme:dark;--bg:#0b0e14;--panel:#131823;--border:#262f42;--gold:#e2b93b;--green:#34d399;--blue:#60a5fa;--red:#f87171;--muted:#94a3b8}
  *{box-sizing:border-box}
  body{margin:0;font:14px/1.5 system-ui,-apple-system,sans-serif;background:var(--bg);color:#e2e8f0}
  header{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:1rem;padding:1rem 1.5rem;border-bottom:1px solid var(--border);background:#0f131d}
  h1{margin:0;font-size:1.2rem;display:flex;align-items:center;gap:.6rem}
  .badge{font-size:.75rem;padding:.18rem .55rem;border-radius:999px;border:1px solid var(--border);background:#1a2130;color:#cbd5e1}
  .badge.ok{border-color:#1f6f52;background:#0f2e24;color:var(--green)}
  .badge.warn{border-color:#785b18;background:#2b210b;color:var(--gold)}
  .badge.err{border-color:#7f1d1d;background:#2c1215;color:var(--red)}
  main{max-width:86rem;margin:0 auto;padding:1.25rem 1.5rem}
  .platform-bar{display:grid;grid-template-columns:repeat(auto-fit,minmax(20rem,1fr));gap:.9rem;margin-bottom:1.2rem}
  .card{background:var(--panel);border:1px solid var(--border);border-radius:.6rem;padding:.9rem 1.1rem}
  .card h3{margin:0 0 .35rem;font-size:.9rem;color:var(--muted);font-weight:600;display:flex;justify-content:space-between;align-items:center}
  .tabs{display:flex;flex-wrap:wrap;gap:.5rem;margin-bottom:1rem}
  .tab{cursor:pointer;padding:.5rem .95rem;border-radius:.5rem;border:1px solid var(--border);background:#151b28;color:#cbd5e1;font-weight:600}
  .tab.active{border-color:var(--blue);background:#17253d;color:#fff}
  .tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(9.5rem,1fr));gap:.75rem;margin-bottom:1rem}
  .tile{background:var(--panel);border:1px solid var(--border);border-radius:.55rem;padding:.75rem;text-align:center}
  .tile b{display:block;font-size:1.65rem;color:#fff}
  .tile span{font-size:.78rem;color:var(--muted)}
  .pipeline{display:flex;flex-wrap:wrap;gap:.45rem;margin:.6rem 0}
  .step{padding:.3rem .65rem;border-radius:.4rem;border:1px solid var(--border);background:#0f141f;color:var(--muted);font-size:.8rem;font-weight:600}
  .step.done{border-color:#1f6f52;background:#0f2e24;color:var(--green)}
  .step.active{border-color:var(--gold);background:#2e240c;color:var(--gold)}
  .grid{display:grid;grid-template-columns:1.35fr 1fr;gap:1rem;margin-top:1rem}
  @media(max-width:960px){.grid{grid-template-columns:1fr}}
  table{width:100%;border-collapse:collapse;font-size:.84rem}
  th,td{text-align:left;padding:.45rem .5rem;border-bottom:1px solid #1e2636}
  th{color:var(--muted);font-weight:600}
  a{color:var(--blue);text-decoration:none}a:hover{text-decoration:underline}
  code,pre{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.8rem}
  .log{max-height:22rem;overflow:auto;background:#090c11;border:1px solid var(--border);border-radius:.45rem;padding:.6rem .75rem}
  .log div{padding:.18rem 0;border-bottom:1px dashed #171e2b;word-break:break-word}
  .btn{display:inline-block;padding:.32rem .7rem;border-radius:.4rem;background:#1e293b;border:1px solid #334155;color:#e2e8f0;font-size:.8rem}
</style>
</head>
<body>
<header>
  <h1>Night Shift · Omega &amp; Future AGI Mission Control <span id="clock" class="badge">loading…</span></h1>
  <div style="display:flex;gap:.5rem;flex-wrap:wrap">
    <a class="btn" href="https://app.futureagi.com" target="_blank" rel="noreferrer">Open Future AGI Cloud ↗</a>
    <a class="btn" href="https://sonarcloud.io/organizations/tirthnandha/projects" target="_blank" rel="noreferrer">SonarQube Cloud ↗</a>
  </div>
</header>
<main>
  <div id="platform" class="platform-bar"></div>
  <div id="tabs" class="tabs"></div>
  <div id="project"></div>
</main>
<script>
let selected = null;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const badgeClass = (s) => s === "ready" || s === "running" || s === "completed" ? "ok" : s === "needs_human" || s === "interrupted" ? "warn" : s === "parked" || s === "failed" ? "err" : "";

function renderPlatform(fi, steps) {
  const fiBadge = fi.cloudEnabled
    ? '<span class="badge ok">Streaming OTLP spans -> ' + esc(fi.projectName) + '</span>'
    : fi.misconfigured
      ? '<span class="badge err">Pair both FI_API_KEY &amp; FI_SECRET_KEY in .env</span>'
      : '<span class="badge warn">Local mode (add FI_API_KEY &amp; FI_SECRET_KEY in .env for Cloud Observe)</span>';
  const studioBadge = fi.studioReady
    ? '<span class="badge ok">omega.studio.json ready · run: npm run studio</span>'
    : '<span class="badge">omega.studio.json missing</span>';
  document.getElementById("platform").innerHTML =
    '<div class="card"><h3><span>Future AGI Cloud Observe</span>' + fiBadge + '</h3>' +
      '<div>Endpoint: <code>' + esc(fi.baseUrl) + '/tracer/v1/traces</code> · Content capture: <code>' + (fi.captureContent ? "on" : "metadata-only") + '</code></div>' +
      '<div style="color:var(--muted);font-size:.8rem;margin-top:.25rem">Omega automatically streams AGENT, LLM, TOOL and CHAIN spans when both FI keys are set.</div></div>' +
    '<div class="card"><h3><span>Omega Studio &amp; Runtime</span>' + studioBadge + '</h3>' +
      '<div>Omega Agents: <code>gemini-4-hydrogen</code> (Triage, Maintainer, Reporter) · Workflow steps: <code>' + steps.length + '</code></div>' +
      '<div style="color:var(--muted);font-size:.8rem;margin-top:.25rem">Tirion Fixer Subagent: <code>gemini-4-neon</code> supervised via Omega SubagentSupervisor.</div></div>';
}

function renderProject(p, steps) {
  if (!p) { document.getElementById("project").innerHTML = '<div class="card">No nightshift*.config.json found.</div>'; return; }
  const doneSet = new Set(p.activeItem?.done || []);
  const nextStep = p.activeItem ? steps.find((s) => !doneSet.has(s)) : null;
  const pipe = steps.map((s) => {
    const cls = doneSet.has(s) ? "done" : s === nextStep ? "active" : "";
    return '<span class="step ' + cls + '">' + esc(s) + '</span>';
  }).join("");
  const activeHtml = p.activeItem
    ? '<div><strong>Active package:</strong> <code>' + esc(p.activeItem.name + " " + p.activeItem.from + " -> " + p.activeItem.to) + '</code>' +
      (p.activeItem.pr ? ' · <a href="' + esc(p.activeItem.pr.url) + '" target="_blank">PR #' + p.activeItem.pr.number + '</a>' : '') + '</div>' +
      '<div class="pipeline">' + pipe + '</div>'
    : '<div style="color:var(--muted)">No item currently executing (' + esc(p.status) + '). Start with: <code>npm run night -- ' + esc(p.configFile) + '</code></div>';

  const reportBtn = p.hasReport
    ? '<a class="btn" href="/report/' + encodeURIComponent(p.configFile) + '" target="_blank">Open 3-Tier Hollywood Morning Report ↗</a>'
    : '<span class="badge">Report writes when shift finishes</span>';

  const rows = p.items.slice(0, 40).map((it) =>
    '<tr><td><code>' + esc(it.name) + '</code></td><td>' + esc(it.from + " -> " + it.to) + '</td>' +
    '<td><span class="badge ' + badgeClass(it.status) + '">' + esc(it.status) + '</span></td>' +
    '<td>' + (it.pr ? '<a href="' + esc(it.pr.url) + '" target="_blank">#' + it.pr.number + '</a>' : '-') + '</td>' +
    '<td>' + esc(it.ci || "-") + ' / ' + esc(it.gate?.status || "-") + (it.ciFixed ? " (CI fixed)" : "") + '</td>' +
    '<td style="color:var(--muted)">' + esc((it.reason || it.tests?.summary || "").slice(0, 90)) + '</td></tr>'
  ).join("") || '<tr><td colspan="6" style="color:var(--muted)">No item states recorded yet.</td></tr>';

  const tirionRows = p.tirionSessions.map((t) =>
    '<tr><td><code>' + esc(t.file.slice(0, 28)) + '</code></td><td><span class="badge ' + badgeClass(t.outcome) + '">' + esc(t.outcome) + '</span></td>' +
    '<td>' + t.toolCalls + '</td><td>$' + t.costUsd.toFixed(3) + '</td><td style="color:var(--muted)">' + esc(t.excerpt.slice(0, 100)) + '</td></tr>'
  ).join("") || '<tr><td colspan="5" style="color:var(--muted)">No headless Tirion sessions recorded for this target yet.</td></tr>';

  const logs = p.recentEvents.map((e) =>
    '<div><code style="color:var(--muted)">' + esc(e.at.slice(11, 19)) + '</code> <strong>' + esc(e.kind) + '</strong> ' +
    (e.item ? '<code>' + esc(e.item.pkg) + '</code> ' : '') + (e.step ? '[' + esc(e.step) + '] ' : '') + esc(e.message) + '</div>'
  ).join("") || '<div style="color:var(--muted)">No log events yet.</div>';

  document.getElementById("project").innerHTML =
    '<div class="card" style="margin-bottom:1rem"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:.5rem;margin-bottom:.5rem">' +
      '<div><strong>' + esc(p.repo) + '</strong> <code>(' + esc(p.configFile) + ')</code> · branch <code>' + esc(p.baseBranch) + '</code> · logs <code>' + esc(p.runsDir) + '/</code> ' +
      '<span class="badge ' + badgeClass(p.status) + '">' + esc(p.status) + (p.pid ? " · PID " + p.pid : "") + '</span></div>' +
      '<div style="display:flex;gap:.5rem;align-items:center">' + reportBtn +
      '<a class="btn" href="https://github.com/' + esc(p.repo) + '/pulls" target="_blank">GitHub PRs ↗</a></div></div>' +
      activeHtml + '</div>' +
    '<div class="tiles">' +
      '<div class="tile"><b>' + p.counts.ready + '</b><span>Ready PRs</span></div>' +
      '<div class="tile"><b>' + p.counts.needsHuman + '</b><span>Needs You</span></div>' +
      '<div class="tile"><b>' + p.counts.parked + '</b><span>Parked</span></div>' +
      '<div class="tile"><b>' + p.counts.queued + '</b><span>Queued (' + p.counts.parkedQueue + ' deferred)</span></div>' +
      '<div class="tile"><b>$' + p.spend.totalUsd.toFixed(2) + '</b><span>of $' + p.capNightUsd.toFixed(2) + ' (Omega $' + p.spend.agentUsd.toFixed(2) + ' / Tirion $' + p.spend.tirionUsd.toFixed(2) + ')</span></div>' +
      '<div class="tile"><b>' + p.spend.tirionRuns + ' / ' + p.omegaTraceEvents + '</b><span>Tirion Runs / Omega Trace Spans</span></div>' +
    '</div>' +
    '<div class="grid">' +
      '<div class="card"><h3>Queue Items &amp; Verification State</h3><div style="overflow:auto;max-height:24rem"><table><thead><tr><th>Package</th><th>Upgrade</th><th>Status</th><th>PR</th><th>CI / Sonar</th><th>Detail</th></tr></thead><tbody>' + rows + '</tbody></table></div></div>' +
      '<div class="card"><h3>Live Event Stream (' + esc(p.runsDir) + ')</h3><div class="log">' + logs + '</div></div>' +
    '</div>' +
    '<div class="card" style="margin-top:1rem"><h3>Headless Tirion Subagent Sessions (Supervised by Omega)</h3><div style="overflow:auto"><table><thead><tr><th>Session</th><th>Outcome</th><th>Tool Calls</th><th>Est. Cost</th><th>Summary / Error</th></tr></thead><tbody>' + tirionRows + '</tbody></table></div></div>';
}

async function refresh() {
  try {
    const res = await fetch("/api/dashboard");
    const data = await res.json();
    document.getElementById("clock").textContent = "Live · " + new Date(data.generatedAt).toLocaleTimeString();
    renderPlatform(data.futureAgi, data.workflowSteps);
    if (!selected && data.projects.length) {
      const running = data.projects.find((p) => p.status === "running");
      selected = (running || data.projects[0]).configFile;
    }
    document.getElementById("tabs").innerHTML = data.projects.map((p) =>
      '<button class="tab ' + (p.configFile === selected ? "active" : "") + '" onclick="selected=\\'' + esc(p.configFile) + '\\';refresh()">' +
      esc(p.repo) + ' <span class="badge ' + badgeClass(p.status) + '">' + esc(p.status) + '</span></button>'
    ).join("");
    renderProject(data.projects.find((p) => p.configFile === selected) || data.projects[0], data.workflowSteps);
  } catch (e) {
    document.getElementById("clock").textContent = "disconnected";
  }
}
refresh();
setInterval(refresh, 2000);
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
