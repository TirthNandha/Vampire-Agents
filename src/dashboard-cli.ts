// Thin CLI entry point for `npm run dashboard`.
import { startDashboardServer } from "./dashboard.js";

const port = Number(process.env["NIGHTSHIFT_DASHBOARD_PORT"] || process.env["PORT"]) || 4173;
const host = process.env["NIGHTSHIFT_DASHBOARD_HOST"] || "127.0.0.1";

const server = await startDashboardServer({ cwd: ".", env: process.env, host, port });
console.log(`Night Shift + Omega / Future AGI Dashboard running at ${server.url}`);
console.log("Press Ctrl+C to stop (stopping the dashboard does not interrupt a running night shift).");

const shutdown = () => {
  void server.close().finally(() => process.exit(0));
};
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
