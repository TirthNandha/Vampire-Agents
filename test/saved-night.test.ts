import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildDashboardSnapshot, startDashboardServer } from "../src/dashboard.js";
import { savedNight } from "../src/saved-night.js";
import { writeJsonAtomic } from "../src/state/atomic.js";
import { createRunLog, type LogEntry, type LogItem } from "../src/tools/log.js";

describe("savedNight", () => {
  let dir: string;
  let runsDir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "nightshift-saved-"));
    runsDir = join(dir, "runs");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const about = (index: number, pkg: string, from: string, to: string): LogItem => ({ index, total: 4, pkg, from, to });
  const qs = about(1, "qs", "6.7.0", "6.17.2");
  const types = about(2, "@types/node", "22.0.0", "22.1.0");
  const vite = about(3, "vite", "6.4.3", "6.4.6");
  const write = (date: string, entries: LogEntry[]) => {
    const log = createRunLog({ runsDir, night: date });
    entries.forEach((entry) => log.write(entry));
  };
  const night: LogEntry[] = [
    { kind: "START", message: "new night" },
    { kind: "STEP", item: qs, step: "triage", message: "reachable: the app parses queries" },
    { kind: "STEP", item: qs, step: "upgrade", message: "nightshift/qs-custom installed" },
    { kind: "STEP", item: qs, step: "test", message: "FAIL 9/10 passing, 1 failing (1 new failures)" },
    { kind: "STEP", item: qs, step: "fix", message: "PASS after 2 attempt(s): 10/10 passing, 0 failing" },
    { kind: "STEP", item: qs, step: "draft-pr", message: "PR #6 https://github.com/o/r/pull/6" },
    { kind: "STEP", item: qs, step: "gate", message: "CI success, SonarQube OK" },
    { kind: "STEP", item: qs, step: "item", message: "ready: PR #6 passed CI and the quality gate" },
    { kind: "STEP", item: types, step: "gate", message: "CI failure" },
    { kind: "STEP", item: types, step: "item", message: "needs_human: CI failed" },
    { kind: "PARK", item: vite, message: "cut off 2 times, so a person should look" },
    { kind: "STEP", item: qs, step: "skip", message: "already ready" },
    { kind: "END", message: "night finished: 4 items, $2.25 spent" }
  ];

  it("returns nothing without a log", () => {
    expect(savedNight(runsDir)).toBeUndefined();
    mkdirSync(join(runsDir, "2026-12-20"), { recursive: true });
    expect(savedNight(runsDir)).toBeUndefined();
    writeFileSync(join(runsDir, "2026-12-20", "events.jsonl"), "");
    expect(savedNight(runsDir)).toBeUndefined();
  });

  it("rebuilds each package's outcome from the latest log", () => {
    write("2026-12-19", [{ kind: "START", message: "new night" }]);
    expect(savedNight(runsDir)).toMatchObject({ date: "2026-12-19", status: "interrupted", queued: 0, items: [], totalUsd: 0 });
    write("2026-12-20", night);
    const saved = savedNight(runsDir);
    expect(saved).toMatchObject({ date: "2026-12-20", status: "finished", queued: 4, totalUsd: 2.25, tirionRuns: 0 });
    expect(saved?.capUsd).toBeUndefined();
    expect(saved?.items[0]).toMatchObject({
      id: "qs-custom",
      status: "ready",
      triage: "reachable: the app parses queries",
      tests: { ok: true, summary: "10/10 passing, 0 failing" },
      fixAttempts: 2,
      pr: { number: 6, url: "https://github.com/o/r/pull/6", isDraft: false },
      ci: "success",
      gate: { status: "OK" },
      done: ["upgrade", "test", "fix", "draft-pr", "gate", "publish"]
    });
    expect(saved?.items[1]).toMatchObject({ id: "types-node-22.1.0", status: "needs_human", reason: "CI failed", ci: "failure" });
    expect(saved?.items[1]?.gate).toBeUndefined();
    expect(saved?.items[2]).toMatchObject({ status: "parked", reason: "cut off 2 times, so a person should look" });
  });

  it("keeps an item cut off after its pull request opened as one for a person", () => {
    write("2026-12-20", [
      { kind: "STEP", item: vite, step: "draft-pr", message: "PR #59 https://github.com/o/r/pull/59" },
      { kind: "PARK", item: vite, message: "cut off 2 times, so a person should look" },
      { kind: "STEP", item: qs, step: "draft-pr", message: "PR #6 https://github.com/o/r/pull/6" },
      { kind: "PARK", item: qs, step: "item", message: "parked: gate failed" }
    ]);
    expect(savedNight(runsDir)?.items.map((item) => [item.status, item.reason])).toEqual([
      ["needs_human", "cut off 2 times, so a person should look"],
      ["parked", "gate failed"]
    ]);
  });

  it("fills the dashboard and crew views until the project has state of its own", async () => {
    writeJsonAtomic(join(dir, "nightshift.config.json"), {
      target: { repo: "o/r", path: "./target", baseBranch: "main", sonarProjectKey: "o_r" },
      budgets: { maxNightUsd: 20, maxItemUsd: 1 },
      limits: { fixAttempts: 3, gateTimeoutMinutes: 20, tirionTimeoutSeconds: 1200 }
    });
    write("2026-12-20", night);
    const folder = join(runsDir, "2026-12-20");
    writeFileSync(join(folder, "morning-report.md"), "- 7 Tirion runs, $2.28 of $10.00 spent\n");
    writeFileSync(join(folder, "morning-report.html"), "<h1>Saved</h1>");

    const project = buildDashboardSnapshot({ cwd: dir, env: {} }).projects[0];
    expect(project).toMatchObject({
      fromLog: true,
      status: "finished",
      nightDate: "2026-12-20",
      capNightUsd: 10,
      hasReport: true,
      counts: { queued: 4, ready: 1, needsHuman: 1, parked: 1, running: 0 },
      spend: { totalUsd: 2.28, tirionRuns: 7 },
      crew: { status: "finished", nightDate: "2026-12-20", counts: { queued: 4, ready: 1 }, spend: { totalUsd: 2.28, capNightUsd: 10 } }
    });
    expect(project?.recentEvents).toHaveLength(night.length);

    const server = await startDashboardServer({ cwd: dir, env: {}, port: 0 });
    try {
      expect(await (await fetch(`${server.url}/report/nightshift.config.json`)).text()).toBe("<h1>Saved</h1>");
    } finally {
      await server.close();
    }

    writeJsonAtomic(join(runsDir, "state", "current-night.json"), { date: "2026-12-21", key: "k", finished: false });
    expect(buildDashboardSnapshot({ cwd: dir, env: {} }).projects[0]).toMatchObject({
      fromLog: false,
      status: "interrupted",
      nightDate: "2026-12-21",
      items: []
    });
  });
});
