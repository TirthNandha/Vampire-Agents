import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { chainsTo, nodeEngineOf, scout } from "../../src/tools/audit.js";
import type { Run, RunResult } from "../../src/tools/exec.js";

const advisory = { title: "Prototype pollution", url: "https://example/1", severity: "high", range: "<6.7.3" };

const audit = {
  vulnerabilities: {
    qs: { severity: "high", isDirect: true, via: [advisory], nodes: ["node_modules/qs"] },
    mocha: { severity: "critical", isDirect: true, via: ["diff"], nodes: ["node_modules/mocha"] }
  }
};

const tree = {
  name: "express",
  dependencies: {
    "body-parser": { dependencies: { qs: {} } },
    qs: {},
    mocha: {}
  }
};

const answers: Record<string, unknown> = {
  "audit --json": audit,
  "audit --omit=dev --json": { vulnerabilities: { qs: audit.vulnerabilities.qs } },
  "outdated --json": { qs: {}, debug: {}, ghost: {} },
  "ls --all --json": tree,
  "view qs versions --json": ["6.7.0", "6.7.3"],
  // npm prints a bare string for a package with one release
  "view mocha versions --json": '"5.2.0"',
  "view debug versions --json": ["2.6.9"]
};

const result = (stdout: unknown, status = 1): RunResult => ({
  stdout: typeof stdout === "string" ? stdout : JSON.stringify(stdout),
  stderr: "",
  status,
  timedOut: false
});

describe("scout", () => {
  let dir: string;
  const calls: string[] = [];
  const npm =
    (override: Record<string, RunResult> = {}): Run =>
    async (_command, args) => {
      const line = args.join(" ");
      calls.push(line);
      return override[line] ?? result(answers[line] ?? "", line.startsWith("install") ? 0 : 1);
    };
  const write = (file: string, value: unknown) => writeFileSync(join(dir, file), JSON.stringify(value));
  const retries = { attempts: 1 };

  beforeEach(() => {
    calls.length = 0;
    dir = mkdtempSync(join(tmpdir(), "nightshift-scout-"));
    write("package.json", { dependencies: { qs: "6.7.0", debug: "2.6.9" }, devDependencies: { mocha: "5.2.0" } });
    write("package-lock.json", {
      packages: {
        "node_modules/qs": { version: "6.7.0" },
        "node_modules/mocha": { version: "5.2.0", dev: true },
        "node_modules/debug": { version: "2.6.9" }
      }
    });
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("reports vulnerable and outdated packages with their copies, chains and releases", async () => {
    const { packages } = await scout({ dir, exec: npm(), retries });
    expect(packages.map((p) => p.name)).toEqual(["qs", "mocha", "debug"]);
    expect(packages[0]).toEqual({
      name: "qs",
      severity: "high",
      shipped: true,
      direct: true,
      advisories: [advisory],
      through: [],
      copies: [{ path: "node_modules/qs", version: "6.7.0" }],
      chains: ["express > body-parser > qs", "express > qs"],
      releases: ["6.7.0", "6.7.3"]
    });
    expect(packages[1]).toMatchObject({ shipped: false, through: ["diff"], releases: ["5.2.0"] });
    expect(packages[2]).toMatchObject({ shipped: true, advisories: [], direct: true });
    expect(packages[2]).not.toHaveProperty("severity");
    expect(calls).not.toContain("install --ignore-scripts --no-audit --no-fund");
  });

  it("installs without scripts when there is no lock file", async () => {
    rmSync(join(dir, "package-lock.json"));
    const failing = npm({ "install --ignore-scripts --no-audit --no-fund": result("", 1) });
    await expect(scout({ dir, exec: failing, retries })).rejects.toThrow("npm install");
  });

  it.each([
    ["audit --json", result({ message: "registry down" }), "npm audit --json exited 1"],
    ["audit --json", result("<html>"), "did not print valid JSON"],
    ["outdated --json", result({ error: { code: "E500" } }), "npm outdated"],
    ["ls --all --json", { ...result({}), timedOut: true }, "timed out"]
  ])("fails when %s does not work", async (line, bad, message) => {
    await expect(scout({ dir, exec: npm({ [line]: bad }), retries })).rejects.toThrow(message);
  });

  it("fails when the lock file does not list a vulnerable copy", async () => {
    write("package-lock.json", { packages: {} });
    await expect(scout({ dir, exec: npm(), retries })).rejects.toThrow("is not in package-lock.json");
  });
});

describe("nodeEngineOf", () => {
  const answer =
    (stdout: string): Run =>
    async (_command, args) => {
      expect(args.slice(0, 3)).toEqual(["view", "qs@6.7.3", "engines.node"]);
      return { stdout, stderr: "", status: 0, timedOut: false };
    };

  it.each([
    ['">=0.6"\n', ">=0.6"],
    ["\n", undefined]
  ])("reads %j", async (stdout, expected) => {
    const engine = await nodeEngineOf({ dir: ".", exec: answer(stdout), name: "qs", version: "6.7.3" });
    expect(engine).toBe(expected);
  });
});

describe("chainsTo", () => {
  it("stops at the limit and returns nothing for an absent package", () => {
    expect(chainsTo(tree, "qs", 1)).toEqual(["express > body-parser > qs"]);
    expect(chainsTo(tree, "absent")).toEqual([]);
    expect(chainsTo({ dependencies: { a: {} } }, "a")).toEqual(["project > a"]);
  });
});
