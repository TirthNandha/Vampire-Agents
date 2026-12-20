import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import semver from "semver";
import { retry, type RetryOptions } from "./exec.js";

export interface NodeCycle {
  cycle: string;
  lts?: string | boolean;
  eol: string | boolean;
}

export type EolFetch = (url: string, init: { signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** Reads declared Node.js versions or ranges from package.json, .nvmrc, .travis.yml, appveyor.yml and GitHub Actions. */
export function readTargetNodeSpecs(dir: string): { source: string; spec: string }[] {
  const found: { source: string; spec: string }[] = [];
  const add = (source: string, raw: string | undefined) => {
    const spec = raw?.trim();
    if (spec && semver.validRange(spec) !== null) found.push({ source, spec });
  };

  const pkgFile = join(dir, "package.json");
  if (existsSync(pkgFile)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgFile, "utf8")) as { engines?: { node?: string } };
      add("package.json#engines.node", pkg.engines?.node);
    } catch {
      // malformed manifest handled elsewhere
    }
  }

  for (const name of [".nvmrc", ".node-version"]) {
    const file = join(dir, name);
    if (existsSync(file)) add(name, readFileSync(file, "utf8").split("\n")[0]);
  }

  const travis = join(dir, ".travis.yml");
  if (existsSync(travis)) {
    const lines = readFileSync(travis, "utf8").split("\n");
    let inNode = false;
    for (const line of lines) {
      if (/^node_js\s*:/.test(line)) {
        inNode = true;
        continue;
      }
      if (inNode) {
        const item = /^\s*-\s*["']?([0-9][^"'\s#]*)["']?/.exec(line);
        if (item) add(".travis.yml", item[1]);
        else if (/^\S/.test(line)) inNode = false;
      }
    }
  }

  const appveyor = join(dir, "appveyor.yml");
  if (existsSync(appveyor)) {
    for (const match of readFileSync(appveyor, "utf8").matchAll(/nodejs_version\s*:\s*["']?([0-9][^"'\s#]*)["']?/g)) {
      add("appveyor.yml", match[1]);
    }
  }

  const workflows = join(dir, ".github", "workflows");
  if (existsSync(workflows)) {
    for (const name of readdirSync(workflows).filter((entry) => /\.ya?ml$/.test(entry))) {
      const text = readFileSync(join(workflows, name), "utf8");
      for (const match of text.matchAll(/node-version\s*:\s*["']?([0-9][^"'\s#,\]]*)["']?/g)) {
        add(`.github/workflows/${name}`, match[1]);
      }
    }
  }

  return found;
}

function cycleKeyOf(spec: string): string | undefined {
  const range = semver.validRange(spec);
  const floor = range ? semver.minVersion(range) : null;
  if (!floor) return undefined;
  return floor.major === 0 ? `${floor.major}.${floor.minor}` : String(floor.major);
}

function isEol(eol: string | boolean, today: string): boolean {
  if (typeof eol === "boolean") return eol;
  return eol < today;
}

/**
 * Compares the target repository's declared Node versions against endoflife.date.
 * Any network failure degrades quietly to `[]` so an external outage never blocks the night.
 */
export async function checkNodeEol(options: {
  dir: string;
  fetch?: EolFetch;
  today?: string;
  retries?: RetryOptions;
}): Promise<string[]> {
  const { dir, fetch: request = fetch, today = new Date().toISOString().slice(0, 10), retries } = options;
  const specs = readTargetNodeSpecs(dir);
  if (specs.length === 0) return [];

  let cycles: NodeCycle[];
  try {
    cycles = await retry(async () => {
      const response = await request("https://endoflife.date/api/nodejs.json", {
        signal: AbortSignal.timeout(15_000)
      });
      if (!response.ok) throw new Error(`endoflife.date answered ${response.status}`);
      return (await response.json()) as NodeCycle[];
    }, retries);
  } catch {
    return [];
  }

  const byCycle = new Map(cycles.map((entry) => [String(entry.cycle), entry]));
  const activeLts = cycles.find((entry) => Boolean(entry.lts) && !isEol(entry.eol, today))?.cycle;
  const hint = activeLts ? `; active LTS is Node ${activeLts}` : "";

  const bySource = new Map<string, { spec: string; cycle: NodeCycle }[]>();
  for (const { source, spec } of specs) {
    const key = cycleKeyOf(spec);
    const cycle = key ? byCycle.get(key) : undefined;
    if (cycle && isEol(cycle.eol, today)) {
      const list = bySource.get(source) ?? [];
      if (!list.some((entry) => entry.spec === spec)) list.push({ spec, cycle });
      bySource.set(source, list);
    }
  }
  const findings: string[] = [];
  for (const [source, list] of bySource) {
    if (list.length === 1) {
      const { spec, cycle } = list[0] as { spec: string; cycle: NodeCycle };
      const when = typeof cycle.eol === "string" ? ` on ${cycle.eol}` : "";
      findings.push(`${source} includes Node ${spec} (Node ${cycle.cycle} reached end-of-life${when}${hint})`);
    } else {
      const shown = list.map((entry) => entry.spec);
      const range = shown.length > 4 ? `${shown[0]}, ${shown[1]} … ${shown.at(-1)}` : shown.join(", ");
      findings.push(`${source} includes ${list.length} end-of-life Node versions (${range}${hint})`);
    }
  }
  return findings;
}
