import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { run, type Run } from "../../src/tools/exec.js";
import {
  collectRuntimeCoverage,
  describeRuntimeCoverage,
  parseNodeModuleFile,
  readV8CoverageDir
} from "../../src/tools/reachability.js";

describe("reachability (Level 3 V8 / c8 dynamic coverage)", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "nightshift-reach-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("extracts innermost regular and scoped package paths from file URLs and paths", () => {
    expect(parseNodeModuleFile("file:///work/app/node_modules/body-parser/node_modules/qs/lib/parse.js")).toEqual({
      pkg: "qs",
      file: "lib/parse.js"
    });
    expect(parseNodeModuleFile("/work/app/node_modules/@scope/pkg/dist/index.js")).toEqual({
      pkg: "@scope/pkg",
      file: "dist/index.js"
    });
    expect(parseNodeModuleFile("file:///work/app/lib/router.js")).toBeUndefined();
    expect(parseNodeModuleFile("file://bad url")).toBeUndefined();
    expect(parseNodeModuleFile("/work/node_modules/@scope")).toBeUndefined();
    expect(parseNodeModuleFile("/work/node_modules/onlypkg")).toBeUndefined();
  });

  it("captures real Node V8 execution inside node_modules and caches by revision", async () => {
    const pkgDir = join(dir, "node_modules", "demo-dep");
    mkdirSync(pkgDir, { recursive: true });
    writeFileSync(
      join(pkgDir, "index.js"),
      "function parseQuery(x) { return x + 1; }\nfunction unusedHelper() { return 0; }\nmodule.exports = { parseQuery, unusedHelper };\n"
    );
    writeFileSync(join(dir, "run-tests.js"), "const { parseQuery } = require('demo-dep'); if (parseQuery(1) !== 2) process.exit(1);\n");

    let runs = 0;
    const spied: Run = async (cmd, args, opts) => {
      runs += 1;
      return run(cmd, args, opts);
    };
    const stateDir = join(dir, "state");
    const first = await collectRuntimeCoverage({
      dir,
      exec: spied,
      runner: { runner: "command", args: [process.execPath, "run-tests.js"] },
      stateDir,
      revision: "rev1"
    });
    expect(first["demo-dep"]).toEqual({
      files: ["index.js"],
      functions: ["parseQuery"]
    });
    expect(describeRuntimeCoverage("demo-dep", first["demo-dep"])).toContain(
      "executed at runtime during the test suite (1 file(s): index.js; functions called: parseQuery)"
    );
    expect(describeRuntimeCoverage("absent", first["absent"])).toContain("not executed during the test suite");

    // Second call at the same revision reads the cache without re-running tests
    const second = await collectRuntimeCoverage({
      dir,
      exec: spied,
      runner: { runner: "command", args: [process.execPath, "run-tests.js"] },
      stateDir,
      revision: "rev1"
    });
    expect(second).toEqual(first);
    expect(runs).toBe(1);
  });

  it("uses c8 --exclude-node-modules=false when c8 is installed in the target, and skips corrupt JSON", async () => {
    mkdirSync(join(dir, "node_modules", ".bin"), { recursive: true });
    writeFileSync(join(dir, "node_modules", ".bin", "c8"), "");
    const seen: string[][] = [];
    const fakeExec: Run = async (cmd, args, opts) => {
      seen.push([cmd, ...args]);
      const covDir = opts.env?.["NODE_V8_COVERAGE"] as string;
      writeFileSync(join(covDir, "bad.json"), "{not-json");
      writeFileSync(
        join(covDir, "coverage-1.json"),
        JSON.stringify({
          result: [
            { url: "/app/node_modules/dead-pkg/index.js", functions: [{ functionName: "never", ranges: [{ count: 0 }] }] },
            { url: "/app/node_modules/live-pkg/lib.js", functions: [{ functionName: "hit", ranges: [{ count: 3 }] }] }
          ]
        })
      );
      return { stdout: "", stderr: "", status: 0, timedOut: false };
    };
    const result = await collectRuntimeCoverage({ dir, exec: fakeExec });
    expect(seen[0]?.slice(0, 4)).toEqual(["npx", "--no-install", "c8", "--exclude-node-modules=false"]);
    expect(result).toEqual({ "live-pkg": { files: ["lib.js"], functions: ["hit"] } });
    expect(readV8CoverageDir(join(dir, "missing"))).toEqual({});
  });
});
