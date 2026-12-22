import type { Env } from "./config.js";
import { dashboardHtml, startDashboardServer, type RunningDashboard } from "./dashboard.js";

export * from "./farm-data.js";

export type RunningFarmServer = RunningDashboard;

/** Renders the unified Vampire Agents dashboard opened directly on the Central Perk Friends Crew view. */
export function farmHtml(): string {
  return dashboardHtml("crew");
}

/**
 * Starts the unified read-only dashboard server opened on the Central Perk Crew tab.
 * Shares 100% of the main dashboard UI, routes (/api/dashboard, /api/farm, /api/farm/stream, /report/*) and design.
 */
export function startFarmServer(options: {
  cwd?: string;
  env?: Env;
  host?: string;
  port?: number;
  alive?: (pid: number) => boolean;
  streamIntervalMs?: number;
} = {}): Promise<RunningFarmServer> {
  return startDashboardServer({
    ...options,
    port: options.port ?? 4174,
    defaultView: "crew"
  });
}
