// Thin CLI entry point for `npm run farm` (opens the unified dashboard on the Central Perk Crew view).
import { startFarmServer } from "./farm.js";

const port = Number(process.env["NIGHTSHIFT_FARM_PORT"]) || 4174;
const host = process.env["NIGHTSHIFT_FARM_HOST"] || "127.0.0.1";

const server = await startFarmServer({ cwd: ".", env: process.env, host, port });
console.log(`Vampire Agents (Central Perk Crew view) running at ${server.url}`);
console.log("Watch the Friends-cast Omega agents, handoffs, and provided vs built-in tools live (read-only).");

const shutdown = () => {
  void server.close().finally(() => process.exit(0));
};
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
