import { describe, expect, it } from "vitest";
import {
  BaselineError,
  parseAudit,
  parseMochaReport,
  recordBaseline,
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
