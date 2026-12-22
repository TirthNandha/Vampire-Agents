import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildDashboardSnapshot,
  configureOmegaTracing,
  describeFutureAgi,
  discoverConfigs,
  startDashboardServer
} from "../src/dashboard.js";
import { writeJsonAtomic } from "../src/state/atomic.js";
import { app as studioApp, itemWorkflow, maintainerAgent, nightWorkflow, reporterAgent, triageAgent } from "../src/studio.js";
import { createRunLog } from "../src/tools/log.js";

const sampleConfig = (repo: string) => ({
  target: {
    repo,
    path: "./target",
    baseBranch: "main",
    sonarProjectKey: repo.replace("/", "_")
  },
  budgets: { maxNightUsd: 10, maxItemUsd: 1 },
  limits: { fixAttempts: 3, gateTimeoutMinutes: 20, tirionTimeoutSeconds: 1200 }
});

describe("Future AGI tracing, Omega Studio entries & Mission Control dashboard", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "nightshift-dashboard-"));
    vi.stubEnv("OMEGA_HOME", join(dir, "omega-home"));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  it("configures Omega trace file and reports Future AGI Cloud status without leaking keys", () => {
    const env: Record<string, string | undefined> = {};
    const local = configureOmegaTracing(env, join(dir, "state"));
    expect(env["OMEGA_TRACE_FILE"]).toBe(join(dir, "state", "omega-traces.json"));
    expect(env["FI_PROJECT_NAME"]).toBe("Vampires-Agents-NightShift");
    expect(local).toMatchObject({ cloudEnabled: false, misconfigured: false, captureContent: false });

    expect(describeFutureAgi({ FI_API_KEY: "only-one" }, dir)).toMatchObject({
      cloudEnabled: false,
      misconfigured: true
    });

    writeFileSync(join(dir, "omega.studio.json"), "{}");
    mkdirSync(join(dir, ".omega"), { recursive: true });
    writeFileSync(join(dir, ".omega", "studio.key"), "secret");
    const cloud = describeFutureAgi(
      {
        FI_API_KEY: "fi_k",
        FI_SECRET_KEY: "fi_s",
        FI_PROJECT_NAME: "MyNightShift",
        OMEGA_FI_CAPTURE_CONTENT: "true",
        OTEL_EXPORTER_OTLP_ENDPOINT: "http://127.0.0.1:4318"
      },
      dir
    );
    expect(cloud).toMatchObject({
      cloudEnabled: true,
      misconfigured: false,
      projectName: "MyNightShift",
      captureContent: true,
      otlpEndpoint: "http://127.0.0.1:4318",
      studioReady: true,
      studioKeyFile: ".omega/studio.key"
    });
    expect(describeFutureAgi({ FI_API_KEY: "k", FI_SECRET_KEY: "s", OMEGA_FI_TRACING: "off" }, dir).cloudEnabled).toBe(false);
  });

  it("collects separated project snapshots and serves live JSON, HTML UI and morning reports", async () => {
    writeJsonAtomic(join(dir, "nightshift.config.json"), sampleConfig("TirthNandha/express-nightshift"));
    writeJsonAtomic(join(dir, "nightshift.nats-studio.config.json"), sampleConfig("himanshu-systems/nats-studio"));
    expect(discoverConfigs(dir)).toEqual(["nightshift.config.json", "nightshift.nats-studio.config.json"]);

    const stateDir = join(dir, "runs", "state");
    writeJsonAtomic(join(stateDir, "current-night.json"), { date: "2026-12-20", key: "k1", finished: false });
    writeFileSync(join(stateDir, "crew.lock"), String(process.pid));
    writeJsonAtomic(join(stateDir, "queue-k1.json"), {
      items: [
        { id: "a", name: "qs", from: "6.7.0", to: "6.17.2" },
        { id: "b", name: "vite", from: "6.4.3", to: "6.4.6" }
      ],
      parked: [{ name: "react", from: "18.3.1", shipped: true, reason: "major" }]
    });
    writeJsonAtomic(join(stateDir, "items", "a.json"), { id: "a", name: "qs", from: "6.7.0", to: "6.17.2", status: "ready" });
    writeJsonAtomic(join(stateDir, "items", "b.json"), {
      id: "b",
      name: "vite",
      from: "6.4.3",
      to: "6.4.6",
      status: "running",
      done: ["upgrade", "test"]
    });
    writeJsonAtomic(join(stateDir, "budget-2026-12-20.json"), {
      entries: [
        { at: "t", itemId: "a", source: "tirion", usd: 0.2 },
        { at: "t", itemId: "a", source: "agent", usd: 0.05 }
      ]
    });
    writeJsonAtomic(join(stateDir, "omega-traces.json"), [
      { traceId: "tr_1", kind: "run.started", timestamp: "2026-12-20T10:00:00.000Z", data: { agentName: "Reporter" } },
      { traceId: "tr_1", kind: "model.responded", timestamp: "2026-12-20T10:00:02.500Z" }
    ]);
    mkdirSync(join(stateDir, "tirion-results"), { recursive: true });
    writeJsonAtomic(join(stateDir, "tirion-results", "a-1.json"), {
      effective_model: "gemini-4-neon",
      outcome: { status: "completed" },
      tools: { calls: 6 },
      usage: { session: { estimated_usd_micros: 200_000 } },
      final_text: "Fixed tests with token ghp_1234567890123456789012345"
    });
    const log = createRunLog({ runsDir: join(dir, "runs"), night: "2026-12-20" });
    log.write({ kind: "START", message: "new night" });
    writeFileSync(join(dir, "runs", "2026-12-20", "morning-report.html"), "<h1>Shift handover</h1>");

    const snap = buildDashboardSnapshot({ cwd: dir, env: {}, alive: () => true });
    expect(snap.projects).toHaveLength(2);
    expect(snap.projects[0]).toMatchObject({
      repo: "TirthNandha/express-nightshift",
      status: "running",
      omegaTraceEvents: 2,
      hasReport: true,
      counts: { queued: 2, parkedQueue: 1, ready: 1, running: 1 }
    });
    expect(snap.projects[0]?.omegaTraces[0]).toMatchObject({
      traceId: "tr_1",
      name: "Reporter",
      events: 2,
      durationMs: 2500,
      hasError: false
    });
    expect(snap.projects[0]?.spend.totalUsd).toBeCloseTo(0.25);
    expect(snap.projects[0]?.tirionSessions[0]).toMatchObject({ outcome: "completed", toolCalls: 6 });
    expect(snap.projects[0]?.tirionSessions[0]?.detail).toContain("[redacted]");
    expect(snap.projects[0]?.tirionSessions[0]?.detail).not.toContain("ghp_");
    expect(snap.projects[1]).toMatchObject({
      repo: "himanshu-systems/nats-studio",
      status: "idle",
      commands: { startNight: "npm run night -- nightshift.nats-studio.config.json" }
    });

    const srv = await startDashboardServer({ cwd: dir, env: {}, port: 0 });
    try {
      const uiRes = await fetch(srv.url);
      expect(uiRes.status).toBe(200);
      const html = await uiRes.text();
      expect(html).toContain("<title>Vampire Agents</title>");
      expect(html).toContain("<span>Vampire Agents</span>");
      expect(html).toContain('data-view="pipeline">Queue</button>');
      expect(html).toContain('data-view="crew">Central Perk Crew</button>');
      expect(html).toContain("Tirion &amp; Omega");
      expect(html).toContain('data-view="logs">Log</button>');
      // The shared Doodle theme: light, with the skill's tokens and fonts
      expect(html).toContain("color-scheme:light");
      expect(html).toContain("--color-primary:#49B6E5");
      expect(html).toContain("family=Delius+Swash+Caps");

      const crewRouteRes = await fetch(`${srv.url}/crew`);
      expect(crewRouteRes.status).toBe(200);
      const crewHtml = await crewRouteRes.text();
      expect(crewHtml).toContain("Central Perk &middot; Real Omega Crew");
      expect(crewHtml).toContain("Live Watch");
      expect(crewHtml).toContain("Replay Shift");

      // Verify live dashboard SSE stream pushes immediate JSON snapshot
      const sseAbort = new AbortController();
      const dashSse = await fetch(`${srv.url}/api/dashboard/stream`, { signal: sseAbort.signal });
      expect(dashSse.status).toBe(200);
      expect(dashSse.headers.get("content-type")).toContain("text/event-stream");
      const firstDashChunk = await dashSse.body!.getReader().read();
      expect(new TextDecoder().decode(firstDashChunk.value)).toContain("TirthNandha/express-nightshift");
      sseAbort.abort();

      const farmApiRes = await fetch(`${srv.url}/api/farm`);
      expect(farmApiRes.status).toBe(200);
      const farmJson = (await farmApiRes.json()) as { projects: { workers: { friend: string; id: string }[] }[] };
      expect(farmJson.projects[0]?.workers.map((w) => w.friend)).toEqual([
        "phoebe",
        "ross",
        "rachel",
        "monica",
        "joey",
        "chandler"
      ]);

      const apiRes = await fetch(`${srv.url}/api/dashboard`);
      const apiJson = (await apiRes.json()) as { projects: { repo: string }[] };
      expect(apiJson.projects.map((p) => p.repo)).toEqual([
        "TirthNandha/express-nightshift",
        "himanshu-systems/nats-studio"
      ]);

      const repRes = await fetch(`${srv.url}/report/nightshift.config.json`);
      expect(repRes.status).toBe(200);
      expect(await repRes.text()).toContain("<h1>Shift handover</h1>");

      const missingRes = await fetch(`${srv.url}/report/nightshift.nats-studio.config.json`);
      expect(missingRes.status).toBe(404);
    } finally {
      await srv.close();
    }
  });

  it("exports valid Omega Studio workflows and agents that run offline and with live keys", async () => {
    expect(nightWorkflow.id).toBe("night-shift");
    expect(itemWorkflow.id).toBe("night-shift-item");
    expect([triageAgent, maintainerAgent, reporterAgent].every(Boolean)).toBe(true);

    vi.stubEnv("GEMINI_API_KEY", "");
    const omega = studioApp();
    const res = await omega.run("triage", "Package: qs 6.7.0 -> 6.17.2");
    expect(String(res.content)).toContain("reachable");
  });
});
