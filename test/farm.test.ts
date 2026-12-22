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

    // 6 Friends characters mapped 1-to-1 to the 6 real Omega runtime entities
    expect(proj.workers.map((w) => ({ id: w.id, friend: w.friend, name: w.name }))).toEqual([
      { id: "night-shift", friend: "phoebe", name: "Phoebe" },
      { id: "triage", friend: "ross", name: "Ross" },
      { id: "maintainer", friend: "rachel", name: "Rachel" },
      { id: "night-shift-item", friend: "monica", name: "Monica" },
      { id: "tirion", friend: "joey", name: "Joey" },
      { id: "reporter", friend: "chandler", name: "Chandler" }
    ]);
    const tirionWorker = proj.workers.find((w) => w.id === "tirion")!;
    expect(tirionWorker.state).toBe("toiling");
    const maintainerWorker = proj.workers.find((w) => w.id === "maintainer")!;
    expect(maintainerWorker.state).toBe("alert");
    expect(maintainerWorker.speech).toContain("Wait. Did anyone merge anything?");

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

    // Inter-agent communication & strict redaction (real Omega entities only, zero self-edges)
    expect(proj.messages.every((m) => m.from !== m.to)).toBe(true);
    expect(proj.edges.some((e) => e.from === "night-shift-item" && e.to === "tirion")).toBe(true);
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
    log.write({ kind: "RETRY", item, step: "fix", message: "retrying transient failure" });
    log.write({ kind: "BUDGET-STOP", message: "night cap reached" });
    log.write({ kind: "END", item, message: "ready, spent $0.12 on this item" });
    log.write({ kind: "END", message: "night finished: 1 items, $0.12 spent" });

    const snap = buildFarmSnapshot({ cwd: dir, env: {}, alive: () => false });
    const proj = snap.projects[0]!;
    expect(proj.status).toBe("interrupted");
    // Whole-log timeline retains every chronological log event for Replay mode + packet transfer routes
    expect(proj.timeline.length).toBeGreaterThanOrEqual(16);
    expect(proj.timeline[0]).toMatchObject({ logKind: "START", from: "night-shift", to: "triage" });
    expect(proj.timeline.some((f) => f.logKind === "RESUME" && f.from === "night-shift" && f.to === "night-shift-item")).toBe(true);
    expect(proj.timeline.some((f) => f.logKind === "BUDGET-STOP" && f.from === "tirion" && f.to === "night-shift")).toBe(true);
    expect(proj.timeline.some((f) => f.logKind === "RETRY" && f.to === "tirion")).toBe(true);
    expect(proj.timeline.at(-1)).toMatchObject({ logKind: "END", from: "night-shift", to: "reporter" });
    const phoebe = proj.workers.find((w) => w.id === "night-shift")!;
    expect(phoebe.state).toBe("alert");
    expect(phoebe.speech).toContain("Someone pulled the plug");
    expect(proj.toolInventory.find((t) => t.name === "scout")?.used).toBe(true);
    expect(proj.toolInventory.find((t) => t.name === "fix")?.used).toBe(true);
    expect(proj.toolInventory.find((t) => t.name === "draft_pr")?.used).toBe(true);
    expect(proj.toolInventory.find((t) => t.name === "publish")?.used).toBe(true);
    expect(proj.toolInventory.find((t) => t.name === "report")?.used).toBe(true);
    expect(proj.toolInventory.find((t) => t.name === "omega_handoff")?.used).toBe(true);

    const html = farmHtml();
    expect(html).toContain("<title>Vampire Agents</title>");
    expect(html).toContain("Central Perk Crew");
    expect(html).toContain("Live Watch");
    expect(html).toContain("Replay Shift");
    expect(html).toContain("crew-replay-bar");
    expect(html).toContain("animateMotion");
    expect(html).toContain("--color-primary:#49B6E5");

    const srv = await startFarmServer({ cwd: dir, env: {}, port: 0, alive: () => false, streamIntervalMs: 5000 });
    try {
      const uiRes = await fetch(srv.url);
      expect(uiRes.status).toBe(200);
      const page = await uiRes.text();
      expect(page).toContain("<title>Vampire Agents</title>");
      expect(page).toContain("Central Perk &middot; Real Omega Crew");
      expect(page).toContain("Agent handoffs &amp; messages");
      expect(page).toContain("Tools &mdash; Provided vs Built-in");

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
    const monica = snap.projects[0]!.workers.find((w) => w.id === "night-shift-item")!;
    expect(monica.friend).toBe("monica");
    expect(monica.state).toBe("waiting");
    expect(monica.speech).toContain("PR #10");
  });

  it("parses ci-fix, sonar-fix, cancelled/failed Tirion sessions, dynamic tool inventory, cache hits, and finished worker states", () => {
    writeJsonAtomic(join(dir, "nightshift.config.json"), sampleConfig("TirthNandha/express-nightshift"));
    const stateDir = join(dir, "runs", "state");
    writeJsonAtomic(join(stateDir, "current-night.json"), { date: "2026-12-24", key: "k4", finished: false });
    writeFileSync(join(stateDir, "crew.lock"), String(process.pid));
    mkdirSync(join(stateDir, "children"), { recursive: true });
    writeFileSync(join(stateDir, "children", String(process.pid)), "pnpm install");

    writeJsonAtomic(join(stateDir, "queue-k4.json"), {
      items: [{ id: "nanoid-3.3.20", name: "nanoid", from: "3.3.16", to: "3.3.20" }],
      parked: []
    });
    writeJsonAtomic(join(stateDir, "items", "nanoid-3.3.20.json"), {
      id: "nanoid-3.3.20",
      name: "nanoid",
      from: "3.3.16",
      to: "3.3.20",
      status: "running",
      done: []
    });

    // Malformed result file ignored safely + valid result file
    mkdirSync(join(stateDir, "tirion-results"), { recursive: true });
    writeFileSync(join(stateDir, "tirion-results", "corrupt.json"), "{not-json");

    // Session 1: sonar-fix cancelled session with dynamic MCP + builtin tools, requests array, and standalone denial
    const sess1 = join(stateDir, "tirion-home", "workspaces", "ws1", "state", "sessions", "sess_sonar_1");
    mkdirSync(sess1, { recursive: true });
    writeJsonAtomic(join(sess1, "metadata.json"), {
      session_id: "sess_sonar_1",
      started_at_ms: 1797900000000,
      ended_at_ms: 1797900005000,
      branch: "nightshift/nanoid-3.3.20",
      mode: "build",
      status: "cancelled",
      first_user_task: "Fix SonarQube quality gate issues on Package: @scope/nanoid",
      cost: { estimated_usd_micros: 45000 },
      metrics: { tool_calls: 3, tool_denials: 1 }
    });
    writeFileSync(
      join(sess1, "events.jsonl"),
      [
        "not-valid-json-line",
        JSON.stringify({ kind: "user_message", summary: "Fix SonarQube quality gate" }),
        JSON.stringify({ ts_unix_ms: 1797900001000, kind: "mcp_catalog_changed", payload: { servers: { sonarqube: {}, custom: {} } } }),
        JSON.stringify({ ts_unix_ms: 1797900001200, kind: "reasoning", payload: { payload: { summary: ["Checking **SonarQube** rule", "Applying fix"] } } }),
        JSON.stringify({ ts_unix_ms: 1797900001400, kind: "approval_requested", payload: { capability: "network", permission: { target: "gh run list" }, reason: "Blocked network" } }),
        JSON.stringify({
          ts_unix_ms: 1797900001600,
          kind: "tool_call",
          payload: {
            call_id: "c1",
            tool: "invoke_deferred_tool",
            arguments: { name: "mcp__dyn__check_gate", arguments: { requests: [{ path: "src/a.ts" }, { path: "src/b.ts" }] } }
          }
        }),
        JSON.stringify({ ts_unix_ms: 1797900001700, kind: "tool_call", payload: { call_id: "c1", tool: "duplicate_ignored" } }),
        JSON.stringify({ ts_unix_ms: 1797900001900, kind: "tool_completed", payload: { call_id: "c1", status: "error", duration_ms: 300 } }),
        JSON.stringify({ ts_unix_ms: 1797900002000, kind: "tool_result", payload: { output: { call_id: "c1", output: "gate error detail" } } }),
        JSON.stringify({
          ts_unix_ms: 1797900002200,
          kind: "tool_call",
          payload: { call_id: "c2", tool: "custom_native_tool", arguments: { foo: 123 } }
        }),
        JSON.stringify({ ts_unix_ms: 1797900002400, kind: "tool_completed", payload: { call_id: "c2", status: "denied", duration_ms: 100 } }),
        JSON.stringify({ ts_unix_ms: 1797900002600, kind: "assistant_completed", payload: { text: "SonarQube analysis complete " + "x".repeat(220) } })
      ].join("\n")
    );

    // Session 2: ci-fix failed session extracted from nightshift/* branch
    const sess2 = join(stateDir, "tirion-home", "workspaces", "ws1", "state", "sessions", "sess_ci_2");
    mkdirSync(sess2, { recursive: true });
    writeJsonAtomic(join(sess2, "metadata.json"), {
      session_id: "sess_ci_2",
      started_at_ms: 1797900010000,
      ended_at_ms: 1797900014000,
      branch: "nightshift/vite-6.4.6",
      mode: "build",
      status: "failed",
      first_user_task: "The GitHub Actions CI pipeline failed on this PR"
    });
    writeFileSync(join(sess2, "events.jsonl"), JSON.stringify({ ts_unix_ms: 1797900011000, kind: "tool_call", payload: { call_id: "c3", tool: "shell" } }) + "\n");

    // Non-sess directory ignored cleanly
    mkdirSync(join(stateDir, "tirion-home", "workspaces", "ws1", "state", "sessions", "ignore_dir"), { recursive: true });

    const log = createRunLog({ runsDir: join(dir, "runs"), night: "2026-12-24" });
    const item = { index: 1, total: 1, pkg: "nanoid", from: "3.3.16", to: "3.3.20" };
    log.write({ kind: "STEP", item, step: "ci-fix", message: "retrying CI" });
    log.write({ kind: "STEP", item, step: "sonar-fix", message: "fixing Sonar" });
    log.write({ kind: "STEP", step: "report", message: "wrote report" });
    log.write({ kind: "END", message: "night finished: 1 items, $0.05 spent" });

    const firstSnap = buildFarmSnapshot({ cwd: dir, env: {}, alive: () => true });
    const proj = firstSnap.projects[0]!;
    expect(proj.workers.find((w) => w.id === "night-shift-item")?.speech).toContain("pnpm install");
    expect(proj.labourSessions.map((s) => s.jobKind)).toEqual(expect.arrayContaining(["sonar-fix", "ci-fix"]));
    expect(proj.labourSessions.map((s) => s.status)).toEqual(expect.arrayContaining(["cancelled", "failed"]));
    expect(proj.toolInventory.find((t) => t.name === "mcp__dyn__check_gate")?.errors).toBe(1);
    expect(proj.toolInventory.find((t) => t.name === "custom_native_tool")?.denials).toBe(1);

    // Second snapshot hits FILE_CACHE cleanly, and finished night activates Chandler (reporter) delivery speech
    writeJsonAtomic(join(stateDir, "current-night.json"), { date: "2026-12-24", key: "k4", finished: true });
    writeFileSync(join(dir, "runs", "2026-12-24", "morning-report.html"), "<h1>Done</h1>");
    const secondSnap = buildFarmSnapshot({ cwd: dir, env: {}, alive: () => false });
    expect(secondSnap.projects[0]!.workers.find((w) => w.id === "reporter")?.speech).toContain("We're going to bed");

    // When current-night.json is absent, falls back to latest sorted dated runs/<YYYY-MM-DD>/events.jsonl
    rmSync(join(stateDir, "current-night.json"), { force: true });
    createRunLog({ runsDir: join(dir, "runs"), night: "2026-12-20" }).write({ kind: "START", message: "new night" });
    const fallbackSnap = buildFarmSnapshot({ cwd: dir, env: {}, alive: () => false });
    expect(fallbackSnap.projects[0]!.timeline.some((f) => f.logKind === "REPORT")).toBe(true);
  });
});
