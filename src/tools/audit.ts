import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { failure, mustRun, retry, type RetryOptions, type Run } from "./exec.js";
import {
  groupPnpmAdvisories,
  isPnpm,
  minimumReleaseAge,
  outdatedByName,
  releasedBefore,
  workspaceManifests,
  type PnpmAuditAdvisory
} from "./pnpm.js";

export interface Advisory {
  title: string;
  url: string;
  severity: string;
  range: string;
}

export interface Copy {
  /** Where the copy sits, such as node_modules/mocha/node_modules/minimist. */
  path: string;
  version: string;
}

export interface ScoutedPackage {
  name: string;
  /** Unset for a package that is only outdated. */
  severity?: string;
  /** False when only development dependencies pull it in. */
  shipped: boolean;
  direct: boolean;
  advisories: Advisory[];
  /** Dependencies this package is vulnerable through. */
  through: string[];
  copies: Copy[];
  /** How the project reaches the package, such as express > body-parser > qs. */
  chains: string[];
  /** Every published version. */
  releases: string[];
}

export interface ScoutReport {
  /** The Node versions the project says it supports, from package.json engines. */
  nodeEngine?: string;
  packages: ScoutedPackage[];
}

export class ScoutError extends Error {
  override name = "ScoutError";
}

interface AuditJson {
  vulnerabilities?: Record<
    string,
    { severity: string; isDirect: boolean; via: (string | Advisory)[]; nodes: string[] }
  >;
  message?: string;
}

interface Manifest {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  engines?: { node?: string };
}

interface Tree {
  name?: string;
  dependencies?: Record<string, Tree>;
}

const COMMAND_TIMEOUT_MS = 180_000;

function parse<T>(text: string, what: string): T {
  try {
    return JSON.parse(text) as T;
  } catch (error) {
    throw new ScoutError(`${what} did not print valid JSON`, { cause: error });
  }
}

/** Up to `limit` routes from the project to a package, in `npm ls --json` output. */
export function chainsTo(tree: Tree, name: string, limit = 3): string[] {
  const found = new Set<string>();
  const walk = (node: Tree, path: string[]) => {
    for (const [child, sub] of Object.entries(node.dependencies ?? {})) {
      if (found.size >= limit) return;
      const next = [...path, child];
      if (child === name) found.add(next.join(" > "));
      else walk(sub, next);
    }
  };
  walk(tree, [tree.name ?? "project"]);
  return [...found];
}

/**
 * Reads what is vulnerable or outdated in an installed project. npm exits non-zero when it has
 * findings, so the JSON decides whether a command worked.
 */
export async function scout(options: {
  dir: string;
  exec: Run;
  retries?: RetryOptions;
}): Promise<ScoutReport> {
  const { dir, exec, retries } = options;
  const toolJson = async <T>(
    cmd: "npm" | "pnpm",
    args: readonly string[],
    what: string,
    ok: (value: T) => boolean
  ): Promise<T> =>
    retry(async () => {
      const result = await exec(cmd, args, { cwd: dir, timeoutMs: COMMAND_TIMEOUT_MS });
      if (result.timedOut) throw failure(cmd, args, result);
      const value = parse<T>(result.stdout || "{}", what);
      if (!ok(value)) throw failure(cmd, args, result);
      return value;
    }, retries);
  const npm = <T>(args: readonly string[], what: string, ok: (value: T) => boolean) => toolJson("npm", args, what, ok);
  const versionsOf = async (name: string) =>
    [await npm<string | string[]>(["view", name, "versions", "--json"], "npm view", (v) => v.length > 0)].flat();

  if (isPnpm(dir)) {
    interface PnpmAuditJson {
      advisories?: Record<string, PnpmAuditAdvisory>;
      metadata?: { vulnerabilities?: Record<string, number> };
    }
    interface PnpmOutdatedEntry {
      current?: string;
      dependencyType?: string;
      dependentPackages?: { name?: string }[];
    }
    if (!existsSync(join(dir, "node_modules"))) {
      const args = ["install", "--ignore-scripts"];
      const installed = await exec("pnpm", args, { cwd: dir, timeoutMs: COMMAND_TIMEOUT_MS });
      if (installed.status !== 0) throw failure("pnpm", args, installed);
    }
    // A target that refuses fresh releases (pnpm's minimumReleaseAge) cannot install them, so they are no candidates
    const ageMinutes = minimumReleaseAge(dir);
    const releasesOf = async (name: string) => {
      const versions = await versionsOf(name);
      if (ageMinutes === undefined) return versions;
      const times = await npm<Record<string, string>>(["view", name, "time", "--json"], "npm view", (v) => typeof v === "object");
      return releasedBefore(versions, times, Date.now() - ageMinutes * 60_000);
    };
    const pnpmAudit = (args: readonly string[]) =>
      toolJson<PnpmAuditJson>("pnpm", args, "pnpm audit", (value) => value.advisories !== undefined || value.metadata !== undefined);
    const all = groupPnpmAdvisories((await pnpmAudit(["audit", "--json"])).advisories);
    const prod = groupPnpmAdvisories((await pnpmAudit(["audit", "--prod", "--json"])).advisories);
    const outdated = await toolJson<Record<string, PnpmOutdatedEntry | PnpmOutdatedEntry[]>>(
      "pnpm",
      ["outdated", "-r", "--format", "json"],
      "pnpm outdated",
      (value) => !("error" in value)
    );
    const manifests = workspaceManifests(dir).map((rel) => parse<Manifest>(readFileSync(join(dir, rel), "utf8"), rel));
    const directNames = new Set(
      manifests.flatMap((m) => [...Object.keys(m.dependencies ?? {}), ...Object.keys(m.devDependencies ?? {})])
    );
    const packages: ScoutedPackage[] = [];
    for (const [name, vuln] of all) {
      packages.push({
        name,
        severity: vuln.severity,
        shipped: prod.has(name),
        direct: directNames.has(name),
        advisories: vuln.advisories,
        through: [],
        copies: vuln.copies,
        chains: vuln.chains,
        releases: await releasesOf(name)
      });
    }
    for (const [name, raw] of outdatedByName(outdated)) {
      if (all.has(name)) continue;
      const entries = raw.filter((entry) => Boolean(entry.current));
      if (entries.length === 0) continue;
      const copies: Copy[] = [];
      for (const entry of entries) {
        const version = entry.current as string;
        if (!copies.some((c) => c.version === version)) copies.push({ path: `${name}@${version}`, version });
      }
      const chains = entries
        .flatMap((e) => (e.dependentPackages ?? []).map((p) => `${p.name ?? "workspace"} > ${name}`))
        .slice(0, 3);
      packages.push({
        name,
        shipped: entries.some((e) => e.dependencyType !== "devDependencies"),
        direct: directNames.has(name),
        advisories: [],
        through: [],
        copies,
        chains,
        releases: await releasesOf(name)
      });
    }
    const nodeEngine = manifests.find((m) => m.engines?.node)?.engines?.node;
    return { ...(nodeEngine === undefined ? {} : { nodeEngine }), packages };
  }

  if (!existsSync(join(dir, "package-lock.json"))) {
    const args = ["install", "--ignore-scripts", "--no-audit", "--no-fund"];
    const installed = await exec("npm", args, { cwd: dir, timeoutMs: COMMAND_TIMEOUT_MS });
    if (installed.status !== 0) throw failure("npm", args, installed);
  }

  const audit = (args: readonly string[]) =>
    npm<AuditJson>(args, "npm audit", (value) => value.vulnerabilities !== undefined);
  const all = await audit(["audit", "--json"]);
  const production = await audit(["audit", "--omit=dev", "--json"]);
  const outdated = await npm<Record<string, unknown>>(
    ["outdated", "--json"],
    "npm outdated",
    (value) => !("error" in value)
  );
  const tree = await npm<Tree>(["ls", "--all", "--json"], "npm ls", (value) => value.dependencies !== undefined);

  const read = <T>(file: string) => parse<T>(readFileSync(join(dir, file), "utf8"), file);
  const manifest = read<Manifest>("package.json");
  const lock = read<{ packages: Record<string, { version?: string; dev?: boolean }> }>("package-lock.json");

  const copiesAt = (name: string, paths: readonly string[]): Copy[] =>
    paths.map((path) => {
      const version = lock.packages[path]?.version;
      if (!version) throw new ScoutError(`${name}: ${path} is not in package-lock.json`);
      return { path, version };
    });

  const describe = async (name: string) => ({
    chains: chainsTo(tree, name),
    releases: [await npm<string | string[]>(["view", name, "versions", "--json"], "npm view", (v) => v.length > 0)].flat()
  });

  const packages: ScoutedPackage[] = [];
  for (const [name, entry] of Object.entries(all.vulnerabilities ?? {})) {
    packages.push({
      name,
      severity: entry.severity,
      shipped: production.vulnerabilities?.[name] !== undefined,
      direct: entry.isDirect,
      advisories: entry.via
        .filter((via): via is Advisory => typeof via !== "string")
        .map(({ title, url, severity, range }) => ({ title, url, severity, range })),
      through: entry.via.filter((via): via is string => typeof via === "string"),
      copies: copiesAt(name, entry.nodes),
      ...(await describe(name))
    });
  }
  for (const name of Object.keys(outdated)) {
    if (all.vulnerabilities?.[name] !== undefined) continue;
    const path = `node_modules/${name}`;
    if (!lock.packages[path]) continue;
    packages.push({
      name,
      shipped: !lock.packages[path].dev,
      direct: name in { ...manifest.dependencies, ...manifest.devDependencies },
      advisories: [],
      through: [],
      copies: copiesAt(name, [path]),
      ...(await describe(name))
    });
  }
  const nodeEngine = manifest.engines?.node;
  return { ...(nodeEngine === undefined ? {} : { nodeEngine }), packages };
}

/** The Node versions one release declares, or undefined when it declares none. */
export async function nodeEngineOf(options: {
  dir: string;
  exec: Run;
  name: string;
  version: string;
  retries?: RetryOptions;
}): Promise<string | undefined> {
  const { dir, exec, name, version, retries } = options;
  const args = ["view", `${name}@${version}`, "engines.node", "--json"];
  const out = await retry(() => mustRun(exec, "npm", args, { cwd: dir, timeoutMs: COMMAND_TIMEOUT_MS }), retries);
  return out.trim() === "" ? undefined : parse<string>(out, "npm view");
}
