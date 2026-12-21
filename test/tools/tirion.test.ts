import { FileSubagentSessionStore, type SubagentSessionRecord } from "@future-agi/omega-core";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askedFor, createTirionRunner, type TirionRunner, type TirionRunnerOptions } from "../../src/tools/tirion.js";

const fake = fileURLToPath(new URL("../fixtures/fake-tirion.mjs", import.meta.url));
const KEY = "fake-gemini-value";

describe("createTirionRunner", () => {
  let dir: string;
  const runners: TirionRunner[] = [];
  beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), "nightshift-tirion-")));
    // Omega encrypts the session file with a key kept in its home; keep tests out of ~/.omega
    vi.stubEnv("OMEGA_HOME", join(dir, "omega-home"));
    writeFileSync(join(dir, "settings.toml"), "schema_version = 1\n");
  });
  afterEach(() => {
    runners.splice(0).forEach((runner) => runner.dispose());
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  const create = (overrides: Partial<TirionRunnerOptions> = {}) => {
    const runner = createTirionRunner({
      stateDir: join(dir, "state"),
      settingsFile: join(dir, "settings.toml"),
      env: { GEMINI_API_KEY: KEY },
      timeoutSeconds: 20,
      retryBackoffMs: 1,
      command: [process.execPath, fake],
      ...overrides
    });
    runners.push(runner);
    return runner;
  };
  const sessions = () => new FileSubagentSessionStore(join(dir, "state", "subagent-sessions.json"));

  it("runs headless in the worktree and reads the result", async () => {
    vi.stubEnv("PARENT_SECRET", "must-not-leak");
    const run = await create().run({ itemId: "qs", prompt: "fix the tests", mode: "build" }, dir);

    expect(run).toMatchObject({
      ok: true,
      status: "succeeded",
      exitCode: 0,
      outcome: "completed",
      retryable: false,
      model: "gemini-4-neon"
    });
    expect(run.costUsd).toBeCloseTo(0.033225);
    const seen = JSON.parse(run.finalText);
    expect(seen).toMatchObject({
      prompt: "fix the tests",
      cwd: dir,
      home: join(dir, "state", "tirion-home"),
      // Not the user's home: Tirion sees none of their settings, caches or credentials
      userHome: join(dir, "state", "tirion-home"),
      hasKey: true,
      sawParentSecret: false
    });
    expect(seen.args.join(" ")).toContain(
      "--prompt - --format result-json --prompt-permission-mode fail-on-ask --mode build " +
        "--access workspace --shell-sandbox required --allow-network " +
        "--build-base-model gemini-4-neon --timeout 20 --result-file "
    );
    expect(readFileSync(join(seen.home, "config", "user-settings.toml"), "utf8")).toBe("schema_version = 1\n");
  });

  it("keeps its state and Tirion's home private, even in folders made before it", () => {
    mkdirSync(join(dir, "state", "tirion-home"), { recursive: true, mode: 0o775 });
    create();
    for (const folder of ["", "tirion-home", "tirion-results"]) {
      expect(statSync(join(dir, "state", folder)).mode & 0o777).toBe(0o700);
    }
  });

  it("passes the SonarQube pair when there is a token", async () => {
    const runner = create({ env: { GEMINI_API_KEY: KEY, SONAR_TOKEN: "fake-sonar", SONAR_ORG: "org" } });
    const run = await runner.run({ itemId: "qs", prompt: "x", mode: "ask" }, dir);
    expect(JSON.parse(run.finalText)).toMatchObject({ sonarOrg: "org" });
  });

  it("saves each run as a session, without the key", async () => {
    await create().run({ itemId: "@scope/pkg", prompt: "explain", mode: "ask" }, dir);
    const saved = await sessions().list();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ status: "succeeded", metadata: { itemId: "@scope/pkg" } });
    // The file is encrypted, so check the decoded records
    expect(JSON.stringify(saved)).not.toContain(KEY);
  });

  it("reports a refused approval as not ok", async () => {
    const run = await create().run({ itemId: "qs", prompt: "deny", mode: "build" }, dir);
    expect(run).toMatchObject({ ok: false, status: "failed", exitCode: 1, denials: 1, error: "approval refused" });
    expect(run.costUsd).toBeUndefined();
  });

  it("says in a few words when Tirion needed a permission", async () => {
    const run = await create().run({ itemId: "qs", prompt: "ask", mode: "build" }, dir);
    expect(run).toMatchObject({
      ok: false,
      denials: 2,
      error: "Tirion needed a permission that nobody grants at night (non-interactive prompt requested permission)"
    });
  });

  it("names the command Tirion asked for, from its own session log", async () => {
    const run = await create().run({ itemId: "qs", prompt: "ask-logged", mode: "ask" }, dir);
    expect(run).toMatchObject({
      ok: false,
      error: "Tirion needed a permission that nobody grants at night (it asked to run `mocha > /tmp/out.json; rm -f /tmp/out.json`)"
    });
  });

  it("finds nothing to name without a session, a log or an ask, and shortens a long command", () => {
    const home = join(dir, "home");
    expect(askedFor(home, "sess_x")).toBeUndefined();
    expect(askedFor(home, undefined)).toBeUndefined();
    const sessions = join(home, "workspaces", "ws", "state", "sessions");
    mkdirSync(join(sessions, "quiet"), { recursive: true });
    writeFileSync(join(sessions, "quiet", "events.jsonl"), '{"kind":"turn_started"}\n');
    expect(askedFor(home, "quiet")).toBeUndefined();
    expect(askedFor(home, "missing")).toBeUndefined();
    mkdirSync(join(sessions, "long"), { recursive: true });
    const target = "x".repeat(300);
    writeFileSync(join(sessions, "long", "events.jsonl"), JSON.stringify({ kind: "approval_requested", payload: { permission: { target } } }));
    expect(askedFor(home, "long")).toBe(`${"x".repeat(200)}...`);
  });

  it("marks a dropped provider connection as retryable", async () => {
    const run = await create().run({ itemId: "qs", prompt: "drop", mode: "build" }, dir);
    expect(run).toMatchObject({ ok: false, exitCode: 75, retryable: true, finalText: "" });
  });

  it("retries a transient exit-75 connection drop and succeeds without losing the item", async () => {
    const run = await create().run({ itemId: "qs", prompt: "drop-once", mode: "ask" }, dir);
    expect(run).toMatchObject({ ok: true, exitCode: 0, retryable: false, finalText: "recovered" });
    expect(run.costUsd).toBeCloseTo(0.012);
    expect(await sessions().list()).toHaveLength(2);

    const pipeRun = await create().run({ itemId: "vite", prompt: "broken-pipe-once", mode: "build" }, dir);
    expect(pipeRun).toMatchObject({ ok: true, exitCode: 0, retryable: false, finalText: "recovered from pipe" });
  });

  it("kills a run that overstays its timeout", async () => {
    const runner = create({ timeoutSeconds: 1, graceSeconds: 0 });
    const run = await runner.run({ itemId: "qs", prompt: "hang", mode: "build" }, dir);
    expect(run).toMatchObject({ ok: false, status: "timed_out" });
  });

  it("cancels runs in flight when stopped", async () => {
    const runner = create();
    const pending = runner.run({ itemId: "qs", prompt: "hang", mode: "build" }, dir);
    await vi.waitFor(async () => expect((await sessions().list())[0]?.status).toBe("running"));
    await runner.stop("terminal closed");
    expect(await pending).toMatchObject({ ok: false, status: "cancelled" });
  });

  it("finds the runs a dead crew left open, once each", async () => {
    const record = (id: string, itemId: string | undefined, over: Partial<SubagentSessionRecord> = {}) => ({
      id,
      task: "t",
      profileId: "tirion-fixer",
      profileName: "Tirion",
      runtime: "shell" as const,
      status: "running" as const,
      createdAt: "2026-12-19T01:00:00.000Z",
      updatedAt: "2026-12-19T01:00:00.000Z",
      budget: { maxDurationMs: 1000 },
      ...(itemId === undefined ? {} : { metadata: { itemId } }),
      ...over
    });
    const runner = create();
    const store = sessions();
    await store.save(record("1", "orphaned"));
    await store.save(record("2", "orphaned", { status: "queued" }));
    await store.save(record("3", "cancelling", { status: "cancel_requested" }));
    await store.save(record("4", "done", { status: "succeeded" }));
    await store.save(record("5", "timed-out", { status: "timed_out" }));
    await store.save(record("6", undefined));

    expect(await runner.sweep()).toEqual(["orphaned", "cancelling"]);
    // Found once, then nothing is left, also after another restart
    expect(await runner.sweep()).toEqual([]);
    expect(await create().sweep()).toEqual([]);
    await store.save(record("7", "later"));
    expect(await create().sweep()).toEqual(["later"]);
  });

  it("refuses to start without a key", () => {
    expect(() => create({ env: {} })).toThrow("GEMINI_API_KEY is not set");
  });
});
