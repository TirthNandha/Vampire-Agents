import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { ItemState } from "../workflows/item.js";

const HEADINGS = [
  ["ready", "Ready to merge"],
  ["needs_human", "Needs you"],
  ["parked", "Parked"],
  ["running", "Unfinished"]
] as const;

/**
 * A stand-in for the Reporter agent, which comes in P6: a plain list of what happened.
 * Nothing here says "passed" without the pull request that shows it.
 */
export function writeReport(file: string, states: readonly ItemState[]): void {
  const lines = ["# Shift handover", ""];
  for (const [status, heading] of HEADINGS) {
    const group = states.filter((state) => state.status === status);
    if (group.length === 0) continue;
    lines.push(`## ${heading}`, "");
    for (const state of group) {
      const link = state.pr ? ` ([PR #${state.pr.number}](${state.pr.url}))` : "";
      lines.push(`- ${state.name} ${state.from} -> ${state.to}${link}: ${state.reason ?? "in progress"}`);
    }
    lines.push("");
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${lines.join("\n")}\n`);
}
