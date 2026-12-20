import semver from "semver";
import type { Advisory, ScoutedPackage, ScoutReport } from "./tools/audit.js";

export interface CopyUpgrade {
  path: string;
  from: string;
  to: string;
}

export interface QueueItem {
  /** Also names the branch, so the same upgrade is never made twice. */
  id: string;
  /** "wording" updates the expected error messages behind the baseline failures. */
  kind: "upgrade" | "wording";
  name: string;
  from: string;
  to: string;
  branch: string;
  severity?: string;
  shipped: boolean;
  direct: boolean;
  advisories: Advisory[];
  through: string[];
  chains: string[];
  copies: CopyUpgrade[];
}

export interface ParkedItem {
  name: string;
  from: string;
  severity?: string;
  shipped: boolean;
  reason: string;
}

export interface Queue {
  items: QueueItem[];
  parked: ParkedItem[];
  /** End-of-life Node.js runtime findings from endoflife.date. */
  runtimeHealth?: string[];
}

export type Verdict = "reachable" | "not_reachable";

export const WORDING_ID = "express-json-wording";

export interface QueueOptions {
  /** The Node version the baseline was recorded on. */
  node: string;
  engineOf: (name: string, version: string) => Promise<string | undefined>;
  /** Titles of the tests that already fail; they become the wording item. */
  baselineFailures?: readonly string[];
  /** Names the item that fixes them. */
  baselineFix?: { id: string; name: string };
}

function floorOf(range: string | undefined): semver.SemVer {
  const valid = range === undefined ? null : semver.validRange(range);
  return semver.minVersion(valid ?? "*") as semver.SemVer;
}

/**
 * Why a release is a runtime jump, or undefined. It is one when it cannot run on the Node the crew
 * tests with, or when a shipped package stops supporting a Node version the project supports.
 */
export function runtimeJump(options: {
  next: string | undefined;
  current: string | undefined;
  project: string | undefined;
  node: string;
  shipped: boolean;
}): string | undefined {
  const { next, current, project, node, shipped } = options;
  if (next === undefined || semver.validRange(next) === null) return undefined;
  if (!semver.satisfies(node, next)) {
    return `needs Node ${next}, and the crew tests on ${node}`;
  }
  const floor = floorOf(next);
  if (shipped && semver.gt(floor, floorOf(current)) && semver.gt(floor, floorOf(project))) {
    return `needs Node ${next}, but the project supports ${project ?? "every version"}`;
  }
  return undefined;
}

export function itemId(name: string, version: string): string {
  return `${name.replace(/^@/, "").replaceAll("/", "-")}-${version}`;
}

const vulnerable = (pkg: ScoutedPackage, version: string) =>
  pkg.advisories.some((advisory) => semver.satisfies(version, advisory.range));

/** The newest clean release within each copy's major, or the reason there is none. */
function plan(pkg: ScoutedPackage): { copies: CopyUpgrade[] } | { reason: string } | undefined {
  const exposed = pkg.copies.filter((copy) => vulnerable(pkg, copy.version));
  // With no advisory of its own, every copy is a candidate
  const candidates = exposed.length > 0 ? exposed : pkg.copies;
  const clean = pkg.releases.filter((release) => !vulnerable(pkg, release));
  const copies: CopyUpgrade[] = [];
  const stuck: string[] = [];
  for (const { path, version } of candidates) {
    const to = semver.maxSatisfying(clean, `^${version}`);
    if (to !== null && semver.gt(to, version)) copies.push({ path, from: version, to });
    else stuck.push(version);
  }
  // A security fix is all or nothing: one copy left vulnerable parks the package
  if (exposed.length > 0 && stuck.length > 0) {
    return { reason: `no fix for ${stuck.join(", ")} without a new major version` };
  }
  if (copies.length > 0) return { copies };
  const newer = pkg.releases.some((release) => semver.prerelease(release) === null && semver.gt(release, stuck[0] as string));
  if (pkg.through.length > 0) return { reason: `only fixed through ${pkg.through.join(", ")}` };
  return newer ? { reason: "only a new major version is newer" } : undefined;
}

export async function buildQueue(report: ScoutReport, options: QueueOptions): Promise<Queue> {
  const { node, engineOf, baselineFailures = [] } = options;
  const fix = options.baselineFix ?? { id: WORDING_ID, name: "express.json() error wording" };
  const items: QueueItem[] = [];
  const parked: ParkedItem[] = [];

  if (baselineFailures.length > 0) {
    items.push({
      id: fix.id,
      kind: "wording",
      name: fix.name,
      from: `${baselineFailures.length} failing tests`,
      to: "passing",
      branch: `nightshift/${fix.id}`,
      shipped: false,
      direct: false,
      advisories: [],
      through: [],
      chains: [],
      copies: []
    });
  }

  for (const pkg of report.packages) {
    const { name, severity, shipped, direct, advisories, through, chains } = pkg;
    const lowest = (versions: string[]) => [...versions].sort(semver.compare)[0] as string;
    const about = { name, shipped, ...(severity === undefined ? {} : { severity }) };
    const installed = lowest(pkg.copies.map((copy) => copy.version));
    const planned = plan(pkg);
    if (planned === undefined) continue;
    if ("reason" in planned) {
      parked.push({ ...about, from: installed, reason: planned.reason });
      continue;
    }

    let jump: string | undefined;
    for (const copy of planned.copies) {
      jump ??= runtimeJump({
        next: await engineOf(name, copy.to),
        current: await engineOf(name, copy.from),
        project: report.nodeEngine,
        node,
        shipped
      });
    }
    if (jump !== undefined) {
      parked.push({ ...about, from: installed, reason: jump });
      continue;
    }

    const to = planned.copies.map((copy) => copy.to).sort(semver.rcompare)[0] as string;
    const id = itemId(name, to);
    items.push({
      ...about,
      id,
      kind: "upgrade",
      from: lowest(planned.copies.map((copy) => copy.from)),
      to,
      branch: `nightshift/${id}`,
      direct,
      advisories,
      through,
      chains,
      copies: planned.copies
    });
  }
  return { items, parked };
}

const SEVERITY: Record<string, number> = { critical: 0, high: 1, moderate: 2, low: 3, info: 4 };

/** Wording fix, reachable critical and high, other reachable, unreachable, dev-only, merely outdated. */
export function tierOf(item: QueueItem, verdict: Verdict | undefined): number {
  if (item.kind === "wording") return 0;
  if (item.severity === undefined) return 5;
  if (!item.shipped) return 4;
  // A missing verdict counts as reachable, the safe side
  if (verdict === "not_reachable") return 3;
  return (SEVERITY[item.severity] ?? 4) <= 1 ? 1 : 2;
}

export function rankQueue(items: readonly QueueItem[], verdicts: Readonly<Record<string, Verdict>> = {}): QueueItem[] {
  return [...items].sort(
    (a, b) =>
      tierOf(a, verdicts[a.id]) - tierOf(b, verdicts[b.id]) ||
      (SEVERITY[a.severity ?? "info"] ?? 4) - (SEVERITY[b.severity ?? "info"] ?? 4) ||
      a.name.localeCompare(b.name)
  );
}
