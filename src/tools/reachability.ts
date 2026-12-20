import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { writeJsonAtomic } from "../state/atomic.js";
import type { Run } from "./exec.js";
import { DEFAULT_RUNNER, testCommand, type TestRunner } from "./runner.js";

export interface RuntimePackageCoverage {
  files: string[];
  functions: string[];
}

interface V8CoverageFile {
  result?: {
    url?: string;
    functions?: { functionName?: string; ranges?: { count?: number }[] }[];
  }[];
}

/** Extracts the innermost package name and relative path from a `.../node_modules/...` script URL or path. */
export function parseNodeModuleFile(urlOrPath: string): { pkg: string; file: string } | undefined {
  let clean = urlOrPath;
  if (clean.startsWith("file://")) {
    try {
      clean = fileURLToPath(clean);
    } catch {
      return undefined;
    }
  }
  const normalized = clean.replaceAll("\\", "/");
  const marker = "/node_modules/";
  const at = normalized.lastIndexOf(marker);
  if (at === -1) return undefined;
  const tail = normalized.slice(at + marker.length);
  const parts = tail.split("/").filter(Boolean);
  if (parts[0]?.startsWith("@")) {
    if (parts.length < 3) return undefined;
    return { pkg: `${parts[0]}/${parts[1]}`, file: parts.slice(2).join("/") };
  }
  if (parts.length < 2 || !parts[0]) return undefined;
  return { pkg: parts[0], file: parts.slice(1).join("/") };
}

/** Reads V8 coverage JSON files (written by `c8 --exclude-node-modules=false` or `NODE_V8_COVERAGE`). */
export function readV8CoverageDir(covDir: string): Record<string, RuntimePackageCoverage> {
  if (!existsSync(covDir)) return {};
  const filesByPkg = new Map<string, Set<string>>();
  const fnsByPkg = new Map<string, Set<string>>();

  for (const entry of readdirSync(covDir)) {
    if (!entry.endsWith(".json")) continue;
    let parsed: V8CoverageFile;
    try {
      parsed = JSON.parse(readFileSync(join(covDir, entry), "utf8")) as V8CoverageFile;
    } catch {
      continue;
    }
    for (const script of parsed.result ?? []) {
      if (!script.url) continue;
      const hit = parseNodeModuleFile(script.url);
      if (!hit) continue;
      const functions = script.functions ?? [];
      const executed = functions.some((fn) => (fn.ranges ?? []).some((range) => (range.count ?? 0) > 0));
      if (!executed) continue;
      let pkgFiles = filesByPkg.get(hit.pkg);
      if (!pkgFiles) {
        pkgFiles = new Set();
        filesByPkg.set(hit.pkg, pkgFiles);
      }
      pkgFiles.add(hit.file);
      let pkgFns = fnsByPkg.get(hit.pkg);
      if (!pkgFns) {
        pkgFns = new Set();
        fnsByPkg.set(hit.pkg, pkgFns);
      }
      for (const fn of functions) {
        if (fn.functionName && (fn.ranges?.[0]?.count ?? 0) > 0) pkgFns.add(fn.functionName);
      }
    }
  }

  return Object.fromEntries(
    [...filesByPkg.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([pkg, files]) => [
        pkg,
        {
          files: [...files].sort((a, b) => a.localeCompare(b)),
          functions: [...(fnsByPkg.get(pkg) ?? [])].sort((a, b) => a.localeCompare(b))
        }
      ])
  );
}

/** Formats one package's Level-3 dynamic runtime execution evidence for Triage. */
export function describeRuntimeCoverage(pkg: string, entry: RuntimePackageCoverage | undefined): string {
  if (!entry || entry.files.length === 0) {
    return `not executed during the test suite (0 files of ${pkg} ran under V8 node_modules coverage)`;
  }
  const shownFiles = entry.files.slice(0, 5).join(", ");
  const shownFns = entry.functions.length > 0 ? `; functions called: ${entry.functions.slice(0, 8).join(", ")}` : "";
  return `executed at runtime during the test suite (${entry.files.length} file(s): ${shownFiles}${shownFns})`;
}

/**
 * Level-3 reachability: runs the target's test suite under `c8 --exclude-node-modules=false` (when
 * c8 is installed in the target) or Node's built-in `NODE_V8_COVERAGE` engine, caching by revision.
 */
export async function collectRuntimeCoverage(options: {
  dir: string;
  exec: Run;
  runner?: TestRunner;
  stateDir?: string;
  revision?: string;
  timeoutMs?: number;
}): Promise<Record<string, RuntimePackageCoverage>> {
  const { dir, exec, runner = DEFAULT_RUNNER, stateDir, revision, timeoutMs = 600_000 } = options;
  const cacheFile = stateDir ? join(stateDir, "runtime-coverage.json") : undefined;
  if (cacheFile && revision && existsSync(cacheFile)) {
    const cached = JSON.parse(readFileSync(cacheFile, "utf8")) as {
      revision?: string;
      packages?: Record<string, RuntimePackageCoverage>;
    };
    if (cached.revision === revision && cached.packages) return cached.packages;
  }

  const covDir = mkdtempSync(join(tmpdir(), "nightshift-v8cov-"));
  try {
    const test = testCommand(runner);
    const testDir = runner.cwd ? join(dir, runner.cwd) : dir;
    const hasC8 = existsSync(join(testDir, "node_modules", ".bin", "c8"));
    const command = hasC8 ? "npx" : test.command;
    const args = hasC8
      ? ["--no-install", "c8", "--exclude-node-modules=false", "--reporter=none", `--temp-directory=${covDir}`, test.command, ...test.args]
      : test.args;
    await exec(command, args, { cwd: testDir, timeoutMs, env: { NODE_V8_COVERAGE: covDir } });
    const packages = readV8CoverageDir(covDir);
    if (cacheFile && revision) writeJsonAtomic(cacheFile, { revision, packages });
    return packages;
  } finally {
    rmSync(covDir, { recursive: true, force: true });
  }
}
