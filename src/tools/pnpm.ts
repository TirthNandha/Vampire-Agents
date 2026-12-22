import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Advisory, Copy } from "./audit.js";

const SEVERITY_ORDER: Record<string, number> = { critical: 4, high: 3, moderate: 2, low: 1, info: 0 };

/** True when the repository uses pnpm (single package or pnpm-workspace.yaml). */
export function isPnpm(dir: string): boolean {
  return existsSync(join(dir, "pnpm-lock.yaml"));
}

/**
 * Relative paths to package.json manifests in a project: root package.json when present, plus
 * one-level workspace packages under apps/* and packages/* (or patterns in pnpm-workspace.yaml).
 */
export function workspaceManifests(dir: string): string[] {
  const found: string[] = [];
  if (existsSync(join(dir, "package.json"))) found.push("package.json");
  const roots = new Set<string>(["apps", "packages"]);
  const wsFile = join(dir, "pnpm-workspace.yaml");
  if (existsSync(wsFile)) {
    for (const rawLine of readFileSync(wsFile, "utf8").split("\n")) {
      const item = rawLine.trim();
      if (!item.startsWith("-")) continue;
      let cleaned = item.slice(1).trim();
      if ((cleaned.startsWith('"') && cleaned.endsWith('"')) || (cleaned.startsWith("'") && cleaned.endsWith("'"))) {
        cleaned = cleaned.slice(1, -1);
      }
      if (cleaned.endsWith("/*")) {
        const group = cleaned.slice(0, -2).trim();
        if (group && !group.includes("*")) roots.add(group);
      }
    }
  }
  for (const group of roots) {
    const folder = join(dir, group);
    if (!existsSync(folder)) continue;
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const rel = `${group}/${entry.name}/package.json`;
      if (existsSync(join(dir, rel))) found.push(rel);
    }
  }
  return found;
}

const WORKSPACE_FILE = "pnpm-workspace.yaml";

function unquote(value: string): string {
  const v = value.trim();
  return (v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")) ? v.slice(1, -1) : v;
}

/** Where the top-level `overrides:` map sits in pnpm-workspace.yaml lines: [first, end) with `first` the key line. */
function overridesBlock(lines: readonly string[]): { first: number; end: number } | undefined {
  const first = lines.findIndex((line) => /^overrides:/.test(line));
  if (first === -1) return undefined;
  const rest = (lines[first] as string).slice("overrides:".length).trim();
  if (rest === "{}") return { first, end: first + 1 };
  if (rest !== "" && !rest.startsWith("#")) {
    throw new Error(`${WORKSPACE_FILE}: only a block-style overrides map can be edited`);
  }
  let end = first + 1;
  while (end < lines.length && /^\s+\S/.test(lines[end] as string)) end += 1;
  return { first, end };
}

/**
 * The overrides in pnpm-workspace.yaml. pnpm 10 and later read overrides only there: the `pnpm`
 * field of package.json is ignored.
 */
export function workspaceOverrides(dir: string): Record<string, string> {
  const file = join(dir, WORKSPACE_FILE);
  if (!existsSync(file)) return {};
  const lines = readFileSync(file, "utf8").split("\n");
  const block = overridesBlock(lines);
  const overrides: Record<string, string> = {};
  for (const line of block ? lines.slice(block.first + 1, block.end) : []) {
    const entry = line.trim();
    if (entry.startsWith("#")) continue;
    // A quoted key may itself hold a colon
    const quote = /^["']/.exec(entry)?.[0];
    const colon = entry.indexOf(":", quote ? entry.indexOf(quote, 1) + 1 : 0);
    if (colon > 0) overrides[unquote(entry.slice(0, colon))] = unquote(entry.slice(colon + 1));
  }
  return overrides;
}

/** Replaces the overrides map in pnpm-workspace.yaml, keeping every other line as it was. */
export function writeWorkspaceOverrides(dir: string, overrides: Readonly<Record<string, string>>): void {
  const file = join(dir, WORKSPACE_FILE);
  const text = existsSync(file) ? readFileSync(file, "utf8") : "";
  const lines = text.split("\n");
  const rendered = [
    "overrides:",
    ...Object.entries(overrides).map(([key, value]) => `  ${JSON.stringify(key)}: ${JSON.stringify(value)}`)
  ];
  const block = overridesBlock(lines);
  if (block) {
    lines.splice(block.first, block.end - block.first, ...rendered);
    writeFileSync(file, lines.join("\n"));
    return;
  }
  let end = text.length;
  while (text[end - 1] === "\n") end -= 1;
  const prefix = text === "" ? "" : `${text.slice(0, end)}\n\n`;
  writeFileSync(file, `${prefix}${rendered.join("\n")}\n`);
}

/**
 * The package name in a `pnpm outdated --format json` key. pnpm 11 writes `name@version` or
 * `name@version (dev)` when a package is outdated in more than one version or dependency type.
 */
export function outdatedPackageName(key: string): string {
  const bare = key.split(" (", 1)[0] as string;
  const at = bare.lastIndexOf("@");
  return at > 0 ? bare.slice(0, at) : bare;
}

/** `pnpm outdated --format json` entries grouped by package name, whatever the pnpm version's keys look like. */
export function outdatedByName<T>(outdated: Readonly<Record<string, T | T[]>>): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const [key, raw] of Object.entries(outdated)) {
    const name = outdatedPackageName(key);
    const entries: T[] = Array.isArray(raw) ? raw : [raw];
    grouped.set(name, [...(grouped.get(name) ?? []), ...entries]);
  }
  return grouped;
}

/** pnpm's `minimumReleaseAge` from pnpm-workspace.yaml, in minutes, or undefined when unset. */
export function minimumReleaseAge(dir: string): number | undefined {
  const file = join(dir, WORKSPACE_FILE);
  if (!existsSync(file)) return undefined;
  const match = /^minimumReleaseAge:\s*(\d+)/m.exec(readFileSync(file, "utf8"));
  const minutes = match ? Number(match[1]) : 0;
  return minutes > 0 ? minutes : undefined;
}

/** The versions published before `cutoff` (ms). A version with no known publish time is kept. */
export function releasedBefore(versions: readonly string[], times: Readonly<Record<string, string>>, cutoff: number): string[] {
  return versions.filter((version) => {
    const at = times[version] ? Date.parse(times[version]) : Number.NaN;
    return !Number.isFinite(at) || at < cutoff;
  });
}

/** Installed versions of `name` recorded in pnpm-lock.yaml (both v6/v8 and v9 formats). */
export function installedPnpmCopies(dir: string, name: string): string[] {
  const lockFile = join(dir, "pnpm-lock.yaml");
  if (!existsSync(lockFile)) return [];
  const escaped = name.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`^  '?\\/?${escaped}@([^':(\\s]+)`, "gm");
  const versions = new Set<string>();
  for (const match of readFileSync(lockFile, "utf8").matchAll(pattern)) {
    if (match[1]) versions.add(match[1]);
  }
  return [...versions];
}

export interface PnpmAuditAdvisory {
  module_name: string;
  severity: string;
  title: string;
  url: string;
  vulnerable_versions: string;
  findings?: { version: string; paths?: string[] }[];
}

export interface PnpmVulnerablePackage {
  name: string;
  severity: string;
  advisories: Advisory[];
  copies: Copy[];
  chains: string[];
}

/** Groups pnpm's classic `advisories` JSON map into one entry per vulnerable package. */
export function groupPnpmAdvisories(
  advisories: Readonly<Record<string, PnpmAuditAdvisory>> | undefined
): Map<string, PnpmVulnerablePackage> {
  const grouped = new Map<string, PnpmVulnerablePackage>();
  for (const adv of Object.values(advisories ?? {})) {
    const name = adv.module_name;
    const current = grouped.get(name) ?? {
      name,
      severity: adv.severity,
      advisories: [],
      copies: [],
      chains: []
    };
    if ((SEVERITY_ORDER[adv.severity] ?? 0) > (SEVERITY_ORDER[current.severity] ?? 0)) {
      current.severity = adv.severity;
    }
    if (!current.advisories.some((a) => a.url === adv.url && a.range === adv.vulnerable_versions)) {
      current.advisories.push({
        title: adv.title,
        url: adv.url,
        severity: adv.severity,
        range: adv.vulnerable_versions
      });
    }
    for (const finding of adv.findings ?? []) {
      const path = `${name}@${finding.version}`;
      if (!current.copies.some((c) => c.version === finding.version)) {
        current.copies.push({ path, version: finding.version });
      }
      for (const rawChain of finding.paths ?? []) {
        const clean = rawChain
          .split(">")
          .map((part) => part.trim().replace(/(?<=.)@[^@]+$/, ""))
          .join(" > ");
        if (current.chains.length < 3 && !current.chains.includes(clean)) {
          current.chains.push(clean);
        }
      }
    }
    grouped.set(name, current);
  }
  return grouped;
}
