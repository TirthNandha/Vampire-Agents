import { describe, expect, it } from "vitest";
import {
  BaselineError,
  parseAudit,
  parseMochaReport,
  recordBaseline,
  recordCiFailures,
  spawnExec,
  type Exec
} from "../../src/tools/baseline.js";

const mocha = JSON.stringify(
  {
    stats: { tests: 3, passes: 1, pending: 0, failures: 2 },
    failures: [{ fullTitle: "b fails" }, { fullTitle: "a fails" }]
  },
  null,
  2
);

const audit = (total: number) =>
  JSON.stringify({
    metadata: { vulnerabilities: { info: 0, low: total, moderate: 0, high: 0, critical: 0, total } },
    vulnerabilities: { send: { severity: "low" }, qs: { severity: "high" } }
  });

describe("parseMochaReport", () => {
  it("sorts failing test names and skips output printed by tests", () => {
    expect(parseMochaReport(`server listening {port}\n${mocha}`)).toEqual({
      tests: 3,
      passes: 1,
      pending: 0,
      failures: 2,
      failing: ["a fails", "b fails"]
    });
  });

  it.each([
    ["no report", "Error: Cannot find module", "no JSON report"],
    ["a cut-off report", "{\n  \"stats\": ", "valid JSON"],
    ["no stats", "{\n}", "no test results"],
    ["zero tests", '{\n"stats":{"tests":0,"passes":0,"pending":0,"failures":0}}', "no test results"]
  ])("rejects %s", (_name, output, message) => {
    expect(() => parseMochaReport(output)).toThrow(message);
  });
});

describe("parseAudit", () => {
  it("keeps the counts and each package's severity, sorted by name", () => {
    const result = parseAudit(audit(2));
    expect(result.counts.total).toBe(2);
    expect(Object.entries(result.packages)).toEqual([
      ["qs", "high"],
      ["send", "low"]
    ]);
  });

  it("reports npm's message when the audit failed", () => {
    expect(() => parseAudit('{"message":"requires an existing lockfile"}')).toThrow(
      "requires an existing lockfile"
    );
  });

  it("rejects output that is not JSON", () => {
    expect(() => parseAudit("")).toThrow(BaselineError);
  });
});

describe("recordBaseline", () => {
  const fake =
    (revision: string): Exec =>
    (command, args) => {
      const stdout =
        command === "git"
          ? revision
          : command === "node"
            ? "v22.24.0\n"
            : command === "npx"
              ? mocha
              : audit(args.includes("--omit=dev") ? 1 : 4);
      return { stdout, stderr: "", status: 1 };
    };

  it("combines the test run and both audits", () => {
    const baseline = recordBaseline({
      dir: "/target",
      repo: "owner/repo",
      exec: fake("abc123\n"),
      now: () => new Date("2026-12-18T15:00:00Z")
    });
    expect(baseline).toMatchObject({
      recordedAt: "2026-12-18T15:00:00.000Z",
      repo: "owner/repo",
      revision: "abc123",
      node: "v22.24.0",
      tests: { failures: 2 },
      audit: { all: { counts: { total: 4 } }, production: { counts: { total: 1 } } }
    });
  });

  it("stops when the target is not a git checkout", () => {
    expect(() => recordBaseline({ dir: "/target", repo: "owner/repo", exec: fake("") })).toThrow(
      "cannot read the revision"
    );
  });
});

describe("spawnExec", () => {
  it("returns output and exit status", () => {
    const result = spawnExec(process.execPath, ["-e", "process.stdout.write('hi'); process.exit(3)"], ".");
    expect(result).toMatchObject({ stdout: "hi", status: 3 });
  });

  it("returns empty output for a command that cannot start", () => {
    expect(spawnExec("no-such-command-here", [], ".")).toEqual({ stdout: "", stderr: "", status: null });
  });
});

describe("recordCiFailures", () => {
  const gh =
    (runs: unknown, jobs: Record<number, unknown>, listStatus = 0): Exec =>
    (_command, args) => {
      if (args[1] === "list") return { stdout: JSON.stringify(runs), stderr: "", status: listStatus };
      const id = Number(args[2]);
      return jobs[id] === undefined ? { stdout: "", stderr: "no run", status: 1 } : { stdout: JSON.stringify(jobs[id]), stderr: "", status: 0 };
    };
  const done = (databaseId: number, conclusion: string) => ({ databaseId, name: `run ${databaseId}`, status: "completed", conclusion });

  it("lists the jobs that already fail on the revision, sorted and once each", () => {
    const exec = gh([done(1, "failure"), done(2, "success"), done(3, "failure")], {
      1: { jobs: [{ name: "fmt", conclusion: "failure" }, { name: "build", conclusion: "skipped" }] },
      3: { jobs: [{ name: "deny", conclusion: "failure" }, { name: "fmt", conclusion: "failure" }] }
    });
    expect(recordCiFailures(exec, "/t", "o/r", "abc")).toEqual(["deny", "fmt"]);
  });

  it("returns an empty list when every run passed", () => {
    expect(recordCiFailures(gh([done(1, "success")], {}), "/t", "o/r", "abc")).toEqual([]);
  });

  it.each([
    ["gh fails", gh([], {}, 1)],
    ["there is no run", gh([], {})],
    ["a run is still going", gh([{ databaseId: 1, name: "CI", status: "in_progress", conclusion: "" }], {})],
    ["a run failed before any job", gh([done(1, "startup_failure")], { 1: { jobs: [] } })],
    ["a run's jobs cannot be read", gh([done(1, "failure")], {})],
    ["gh prints something that is not a run list", gh({ message: "Not Found" }, {})],
    ["gh prints something that is not JSON", (() => ({ stdout: "HTTP 502", stderr: "", status: 0 })) as Exec]
  ])("does not guess when %s", (_why, exec) => {
    expect(recordCiFailures(exec, "/t", "o/r", "abc")).toBeUndefined();
  });
});
