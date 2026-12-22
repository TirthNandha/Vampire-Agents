import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildFarmSnapshot,
  discoverProvidedMcpTools,
  farmHtml,
  startFarmServer,
  type FarmSnapshot
} from "../src/farm.js";
import { writeJsonAtomic } from "../src/state/atomic.js";
import { createRunLog } from "../src/tools/log.js";

const sampleConfig = (repo: string) => ({
  target: {
    repo,
    path: "./target",
    baseBranch: "baseline",
    sonarProjectKey: repo.replace("/", "_")
  },
  budgets: { maxNightUsd: 20, maxItemUsd: 1 },
  limits: { fixAttempts: 3, gateTimeoutMinutes: 20, tirionTimeoutSeconds: 1200 }
});

describe("Night Farm: Workers, Message Passing, and Provided vs Built-in Tool Observatory", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "nightshift-farm-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("discovers provided MCP tools from tirion-settings.toml and user-settings.toml without mutating disk", () => {
    mkdirSync(join(dir, "config"), { recursive: true });
    writeFileSync(
      join(dir, "config", "tirion-settings.toml"),
      [
        "schema_version = 1",
        "[mcp.servers.sonarqube]",
        'enabled_tools = ["get_project_quality_gate_status", "show_rule"]',
        "[permissions]",
        'allow = ["MCP(mcp__sonarqube__get_file_coverage_details)", "MCP(mcp__custom__inspect_ast)"]'
      ].join("\n")
    );

    const tools = discoverProvidedMcpTools(dir, join(dir, "runs", "state"));
    expect(tools.map((t) => t.name)).toEqual([
      "mcp__sonarqube__get_project_quality_gate_status",
      "mcp__sonarqube__show_rule",
      "mcp__sonarqube__get_file_coverage_details",
      "mcp__custom__inspect_ast"
    ]);
    expect(tools.every((t) => t.origin === "provided" && t.category === "mcp_provided")).toBe(true);
    expect(existsSync(join(dir, "runs"))).toBe(false);
  });

  it("aggregates live workers, message passing, provided vs built-in tools, denials, and redacts secrets", () => {
    mkdirSync(join(dir, "config"), { recursive: true });
    writeFileSync(
      join(dir, "config", "tirion-settings.toml"),
      [
        "[mcp.servers.sonarqube]",
        'enabled_tools = ["show_rule", "search_sonar_issues_in_projects"]'
      ].join("\n")
    );

    writeJsonAtomic(join(dir, "nightshift.config.json"), sampleConfig("TirthNandha/express-nightshift"));
    writeJsonAtomic(join(dir, "nightshift.idle.config.json"), sampleConfig("TirthNandha/idle-target"));

    const stateDir = join(dir, "runs", "state");
    writeJsonAtomic(join(stateDir, "current-night.json"), { date: "2026-12-21", key: "k1", finished: false });
    writeFileSync(join(stateDir, "crew.lock"), String(process.pid));

    // Active tracked OS child command
    mkdirSync(join(stateDir, "children"), { recursive: true });
    writeFileSync(join(stateDir, "children", String(process.pid)), "mocha");

    writeJsonAtomic(join(stateDir, "queue-k1.json"), {
      items: [
        { id: "qs-6.17.2", name: "qs", from: "6.7.0", to: "6.17.2" },
        { id: "body-parser-1.20.9", name: "body-parser", from: "1.19.0", to: "1.20.9" }
      ],
      parked: [{ name: "express", from: "4.17.1", shipped: true, severity: "high", reason: "major bump to 5.x" }]
    });

    writeJsonAtomic(join(stateDir, "items", "qs-6.17.2.json"), {
      id: "qs-6.17.2",
      name: "qs",
      from: "6.7.0",
      to: "6.17.2",
      status: "ready",
      done: ["upgrade", "test", "fix", "draft-pr", "gate", "publish"],
      pr: { number: 14, url: "https://github.com/TirthNandha/express-nightshift/pull/14" }
    });
    writeJsonAtomic(join(stateDir, "items", "body-parser-1.20.9.json"), {
      id: "body-parser-1.20.9",
      name: "body-parser",
      from: "1.19.0",
      to: "1.20.9",
      status: "running",
      done: ["upgrade", "test"]
    });

    // Saved risky handoff note to Maintainer
    writeJsonAtomic(join(stateDir, "triage", "parked-express-4.17.1.json"), {
      handoff: "Major jump to Express 5 changes router signatures; needs human approval."
    });

    writeJsonAtomic(join(stateDir, "budget-2026-12-21.json"), {
      entries: [
        { at: "2026-12-21T01:02:00.000Z", itemId: "qs-6.17.2", source: "agent", usd: 0.04 },
        { at: "2026-12-21T01:05:00.000Z", itemId: "body-parser-1.20.9", source: "tirion", usd: 0.18 }
      ]
    });

    // Live Omega trace stream (testing partial/line-by-line JSON recovery too)
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(
      join(stateDir, "omega-traces.json"),
      [
        "[",
        JSON.stringify({
          id: "e1",
          traceId: "tr_triage",
          runId: "run_triage_1",
          kind: "run.started",
          timestamp: "2026-12-21T01:01:00.000Z",
          data: { agentId: "triage", agentName: "Triage" }
        }) + ",",
        JSON.stringify({
          id: "e2",
          traceId: "tr_triage",
          runId: "run_triage_1",
          kind: "model.requested",
          timestamp: "2026-12-21T01:01:01.000Z",
          data: { requestModel: "gemini-4-hydrogen", turn: 0 }
        }) + ",",
        JSON.stringify({
          id: "e3",
          traceId: "tr_triage",
          runId: "run_triage_1",
          kind: "model.responded",
          timestamp: "2026-12-21T01:01:03.000Z",
          data: {
            responseModel: "gemini-4-hydrogen",
            turn: 0,
            hasHandoff: false,
            usage: { inputTokens: 800, outputTokens: 60, totalTokens: 860 }
          }
        }) + ",",
        JSON.stringify({
          id: "e4",
          traceId: "tr_item",
          runId: "wf_1",
          kind: "tool.started",
          timestamp: "2026-12-21T01:03:00.000Z",
          data: { name: "upgrade", callId: "tc_upg", nodeId: "upgrade" }
        }) + ",",
        JSON.stringify({
          id: "e5",
          traceId: "tr_item",
          runId: "wf_1",
          kind: "tool.finished",
          timestamp: "2026-12-21T01:03:02.000Z",
          data: { name: "upgrade", callId: "tc_upg", durationMs: 2000, ok: true }
        }) + ",",
        JSON.stringify({
          id: "e6",
          traceId: "tr_a2a",
          runId: "run_triage_2",
          kind: "agent.message.sent",
          timestamp: "2026-12-21T01:03:05.000Z",
          data: { fromAgentId: "triage", toAgentId: "maintainer", summary: "Escalating major bump with key test_gemini_secret_value_999" }
        }),
        "{\"truncated_mid_write\":"
      ].join("\n")
    );

    // Live Tirion session inside tirion-home (currently running build-mode Sonar/code fix!)
    const sessDir = join(
      stateDir,
      "tirion-home",
      "workspaces",
      "ws-bp",
      "state",
      "sessions",
      "sess_live123456"
    );
    mkdirSync(sessDir, { recursive: true });
    writeJsonAtomic(join(sessDir, "metadata.json"), {
      session_id: "sess_live123456",
      started_at_ms: Date.parse("2026-12-21T01:04:00.000Z"),
      last_activity_at_ms: Date.parse("2026-12-21T01:04:30.000Z"),
      ended_at_ms: null,
      branch: "nightshift/body-parser-1.20.9",
      model: "gemini-4-neon",
      mode: "build",
      status: "running",
      first_user_task: "Fix SonarQube quality gate issues for Package: body-parser 1.19.0 using token ghp_1234567890123456789012345"
    });
    writeFileSync(
      join(sessDir, "events.jsonl"),
      [
        JSON.stringify({
          ts_unix_ms: Date.parse("2026-12-21T01:04:05.000Z"),
          kind: "reasoning",
          payload: { payload: { summary: ["**Checking SonarQube rule** Inspecting lib/read.js for rule violations."] } }
        }),
        JSON.stringify({
          ts_unix_ms: Date.parse("2026-12-21T01:04:10.000Z"),
          kind: "tool_call",
          summary: "invoke_deferred_tool",
          payload: {
            call_id: "c_mcp_1",
            tool: "invoke_deferred_tool",
            arguments: { name: "mcp__sonarqube__show_rule", arguments: { key: "javascript:S3776" } }
          }
        }),
        JSON.stringify({
          ts_unix_ms: Date.parse("2026-12-21T01:04:11.000Z"),
          kind: "tool_completed",
          payload: { call_id: "c_mcp_1", status: "success", duration_ms: 140 }
        }),
        JSON.stringify({
          ts_unix_ms: Date.parse("2026-12-21T01:04:12.000Z"),
          kind: "tool_result",
          payload: { output: { call_id: "c_mcp_1", output: "Cognitive complexity rule details" } }
        }),
        JSON.stringify({
          ts_unix_ms: Date.parse("2026-12-21T01:04:15.000Z"),
          kind: "tool_call",
          summary: "read_slice",
          payload: {
            call_id: "c_read_1",
            tool: "read_slice",
            arguments: { requests: [{ path: "lib/read.js" }, { path: "index.js" }] }
          }
        }),
        JSON.stringify({
          ts_unix_ms: Date.parse("2026-12-21T01:04:16.000Z"),
          kind: "tool_completed",
          payload: { call_id: "c_read_1", status: "success", duration_ms: 12 }
        }),
        JSON.stringify({
          ts_unix_ms: Date.parse("2026-12-21T01:04:20.000Z"),
          kind: "approval_decided",
          payload: { decision: "deny", capability: "shell", target: "rm -rf /tmp/foo", reason: "Denied by night policy" }
        }),
        JSON.stringify({
          ts_unix_ms: Date.parse("2026-12-21T01:04:28.000Z"),
          kind: "assistant_completed",
          payload: { text: "Refactored lib/read.js to satisfy javascript:S3776." }
        })
      ].join("\n")
    );

    // Also a standalone tirion-results file without tirion-home (fallback path)
    mkdirSync(join(stateDir, "tirion-results"), { recursive: true });
    writeJsonAtomic(join(stateDir, "tirion-results", "qs-6.17.2-1.json"), {
      session_id: "sess_qs_ask",
      effective_model: "gemini-4-neon",
      outcome: { status: "completed" },
      tools: { calls: 4 },
      usage: { session: { estimated_usd_micros: 90_000 } },
      final_text: "qs.parse is directly exposed.\nVERDICT: reachable"
    });

    const log = createRunLog({ runsDir: join(dir, "runs"), night: "2026-12-21" });
    log.write({ kind: "START", message: "new night" });
    log.write({
      kind: "START",
      item: { index: 1, total: 2, pkg: "qs", from: "6.7.0", to: "6.17.2" },
      message: "triage"
    });
    log.write({
      kind: "STEP",
      item: { index: 1, total: 2, pkg: "qs", from: "6.7.0", to: "6.17.2" },
      step: "triage",
      message: "reachable: qs.parse exposed"
    });

    const snap = buildFarmSnapshot({
      cwd: dir,
      env: { GEMINI_API_KEY: "test_gemini_secret_value_999" },
      alive: () => true
    });

    expect(snap.projects).toHaveLength(2);
    const proj = snap.projects[0]!;
    expect(proj.status).toBe("running");
    expect(proj.activeItem).toMatchObject({ name: "body-parser", activeStep: "fix" });
    expect(proj.activeCommands).toEqual([{ pid: process.pid, command: "mocha" }]);

    // 9 distinct workers on the farm
    expect(proj.workers.map((w) => w.id)).toEqual([
      "foreman",
      "scout",
      "triage",
      "maintainer",
      "upgrader",
      "tester",
      "tirion",
      "gatekeeper",
      "reporter"
    ]);
    const tirionWorker = proj.workers.find((w) => w.id === "tirion")!;
    expect(tirionWorker.state).toBe("toiling");
    const maintainerWorker = proj.workers.find((w) => w.id === "maintainer")!;
    expect(maintainerWorker.state).toBe("alert");

    // Provided vs Built-in tools
    const showRule = proj.toolInventory.find((t) => t.name === "mcp__sonarqube__show_rule")!;
    expect(showRule).toMatchObject({ origin: "provided", category: "mcp_provided", used: true, calls: 1 });

    const unusedMcp = proj.toolInventory.find((t) => t.name === "mcp__sonarqube__search_sonar_issues_in_projects")!;
    expect(unusedMcp).toMatchObject({ origin: "provided", category: "mcp_provided", used: false, calls: 0 });

    const upgradeTool = proj.toolInventory.find((t) => t.name === "upgrade")!;
    expect(upgradeTool).toMatchObject({ origin: "provided", category: "omega_workflow", used: true, calls: 1 });

    const readSlice = proj.toolInventory.find((t) => t.name === "read_slice")!;
    expect(readSlice).toMatchObject({ origin: "builtin", category: "tirion_builtin", used: true });

    expect(proj.toolSummary.providedTotal).toBeGreaterThanOrEqual(13);
    expect(proj.toolSummary.providedUsed).toBeGreaterThanOrEqual(2);
    expect(proj.toolSummary.builtinUsed).toBeGreaterThanOrEqual(3);
    expect(proj.toolSummary.denials).toBeGreaterThanOrEqual(1);

    // Inter-agent communication & strict redaction
    expect(proj.edges.some((e) => e.from === "gatekeeper" && e.to === "tirion")).toBe(true);
    expect(proj.edges.some((e) => e.from === "triage" && e.to === "maintainer")).toBe(true);

    const serialized = JSON.stringify(snap);
    expect(serialized).not.toContain("ghp_1234567890123456789012345");
    expect(serialized).not.toContain("test_gemini_secret_value_999");
    expect(serialized).toContain("[redacted]");

    // Idle target never gets trace or state directories created by read-only farm snapshot
    expect(existsSync(join(dir, "runs", "state-TirthNandha__idle-target"))).toBe(false);
  });

  it("synthesizes workflow tool swings and handoffs from events.jsonl when omega-traces is absent and serves HTML, JSON and SSE", async () => {
    writeJsonAtomic(join(dir, "nightshift.config.json"), sampleConfig("TirthNandha/express-nightshift"));
    const stateDir = join(dir, "runs", "state");
    writeJsonAtomic(join(stateDir, "current-night.json"), { date: "2026-12-22", key: "k2", finished: false });
    writeFileSync(join(stateDir, "crew.lock"), "999999");

    const log = createRunLog({ runsDir: join(dir, "runs"), night: "2026-12-22" });
    const item = { index: 1, total: 1, pkg: "serve-static", from: "1.14.1", to: "1.16.3" };
    log.write({ kind: "START", message: "new night" });
    log.write({ kind: "RESUME", message: "unfinished night found; stopped 0 left-over process(es)" });
    log.write({ kind: "START", item, message: "triage" });
    log.write({ kind: "STEP", item, step: "triage", message: "reachable: static middleware exposed" });
    log.write({ kind: "STEP", item, step: "upgrade", message: "nightshift/serve-static-1.16.3 installed" });
    log.write({ kind: "STEP", item, step: "test", message: "FAIL 1 test failed" });
    log.write({ kind: "STEP", item, step: "fix", message: "PASS after 1 attempt(s)" });
    log.write({ kind: "STEP", item, step: "draft-pr", message: "PR #5 https://github.com/TirthNandha/express-nightshift/pull/5" });
    log.write({ kind: "STEP", item, step: "gate", message: "CI success, SonarQube OK" });
    log.write({ kind: "STEP", item, step: "item", message: "ready: PR #5 passed CI and the quality gate" });
    log.write({ kind: "PARK", message: "express 4.17.1: Triage handed it to a person, approval needed: major upgrade" });
    log.write({ kind: "PARK", item, step: "upgrade", message: "parked: nothing to change" });
    log.write({ kind: "END", message: "night finished: 1 items, $0.12 spent" });

    const snap = buildFarmSnapshot({ cwd: dir, env: {}, alive: () => false });
    const proj = snap.projects[0]!;
    expect(proj.status).toBe("interrupted");
    expect(proj.workers.find((w) => w.id === "foreman")?.state).toBe("alert");
    expect(proj.toolInventory.find((t) => t.name === "scout")?.used).toBe(true);
    expect(proj.toolInventory.find((t) => t.name === "fix")?.used).toBe(true);
    expect(proj.toolInventory.find((t) => t.name === "draft_pr")?.used).toBe(true);
    expect(proj.toolInventory.find((t) => t.name === "publish")?.used).toBe(true);
    expect(proj.toolInventory.find((t) => t.name === "report")?.used).toBe(true);
    expect(proj.toolInventory.find((t) => t.name === "omega_handoff")?.used).toBe(true);

    const html = farmHtml();
    expect(html).toContain("Vampire Agents &middot; Night Farm");
    expect(html).toContain("--color-primary:#49B6E5");

    const srv = await startFarmServer({ cwd: dir, env: {}, port: 0, alive: () => false, streamIntervalMs: 5000 });
    try {
      const uiRes = await fetch(srv.url);
      expect(uiRes.status).toBe(200);
      const page = await uiRes.text();
      expect(page).toContain("<title>Vampire Agents · Night Farm</title>");
      expect(page).toContain("Farm Field (Workers &amp; Labour)");
      expect(page).toContain("Barn Post (Message Passing)");
      expect(page).toContain("Tool Shed (Provided vs Built-in)");

      const apiRes = await fetch(`${srv.url}/api/farm`);
      expect(apiRes.status).toBe(200);
      const apiJson = (await apiRes.json()) as FarmSnapshot;
      expect(apiJson.projects[0]?.repo).toBe("TirthNandha/express-nightshift");

      // Verify SSE endpoint streams an initial snapshot event cleanly
      const controller = new AbortController();
      const sseRes = await fetch(`${srv.url}/api/farm/stream`, { signal: controller.signal });
      expect(sseRes.status).toBe(200);
      expect(sseRes.headers.get("content-type")).toContain("text/event-stream");
      const reader = sseRes.body!.getReader();
      const firstChunk = await reader.read();
      const text = new TextDecoder().decode(firstChunk.value);
      expect(text).toContain("data: {");
      expect(text).toContain("TirthNandha/express-nightshift");
      controller.abort();
    } finally {
      await srv.close();
    }
  });

  it("handles gate-waiting workers, finished reports, and skips malformed configs cleanly", () => {
    writeFileSync(join(dir, "nightshift.broken.config.json"), "{ invalid json");
    writeJsonAtomic(join(dir, "nightshift.config.json"), sampleConfig("TirthNandha/express-nightshift"));
    const stateDir = join(dir, "runs", "state");
    writeJsonAtomic(join(stateDir, "current-night.json"), { date: "2026-12-23", key: "k3", finished: false });
    writeFileSync(join(stateDir, "crew.lock"), String(process.pid));
    writeJsonAtomic(join(stateDir, "queue-k3.json"), {
      items: [{ id: "morgan-1.12.1", name: "morgan", from: "1.9.1", to: "1.12.1" }],
      parked: []
    });
    writeJsonAtomic(join(stateDir, "items", "morgan-1.12.1.json"), {
      id: "morgan-1.12.1",
      name: "morgan",
      from: "1.9.1",
      to: "1.12.1",
      status: "running",
      done: ["upgrade", "test", "fix", "draft-pr"],
      pr: { number: 10, url: "https://github.com/TirthNandha/express-nightshift/pull/10" }
    });
    mkdirSync(join(dir, "runs", "2026-12-23"), { recursive: true });
    writeFileSync(join(dir, "runs", "2026-12-23", "morning-report.html"), "<h1>Report</h1>");

    const snap = buildFarmSnapshot({ cwd: dir, env: {}, alive: () => true });
    expect(snap.projects).toHaveLength(1);
    const gatekeeper = snap.projects[0]!.workers.find((w) => w.id === "gatekeeper")!;
    expect(gatekeeper.state).toBe("waiting");
    expect(gatekeeper.speech).toContain("PR #10");
  });
});
