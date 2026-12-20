import { existsSync, readdirSync, readFileSync } from "node:fs";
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
