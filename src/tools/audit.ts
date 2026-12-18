import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { failure, mustRun, retry, type RetryOptions, type Run } from "./exec.js";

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
  const npm = async <T>(args: readonly string[], what: string, ok: (value: T) => boolean): Promise<T> =>
    retry(async () => {
      const result = await exec("npm", args, { cwd: dir, timeoutMs: COMMAND_TIMEOUT_MS });
      if (result.timedOut) throw failure("npm", args, result);
      const value = parse<T>(result.stdout || "{}", what);
      if (!ok(value)) throw failure("npm", args, result);
      return value;
    }, retries);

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
