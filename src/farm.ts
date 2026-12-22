import { createServer, type Server } from "node:http";
import type { Env } from "./config.js";
import { buildFarmSnapshot } from "./farm-data.js";
import { farmHtml } from "./farm-ui.js";

export * from "./farm-data.js";
export { farmHtml } from "./farm-ui.js";

export interface RunningFarmServer {
  server: Server;
  port: number;
  url: string;
  close: () => Promise<void>;
}

/**
 * Starts the read-only Night Farm live observatory web server (default http://127.0.0.1:4174).
 * Never mutates crew files, locks or environment, so it is safe to run alongside an unattended night.
 */
export function startFarmServer(options: {
  cwd?: string;
  env?: Env;
  host?: string;
  port?: number;
  alive?: (pid: number) => boolean;
  streamIntervalMs?: number;
} = {}): Promise<RunningFarmServer> {
  const {
    cwd = ".",
    env = process.env,
    host = "127.0.0.1",
    port = 4174,
    alive,
    streamIntervalMs = 1500
  } = options;

  const snapshot = () => buildFarmSnapshot({ cwd, env, ...(alive ? { alive } : {}) });
  const sseTimers = new Set<ReturnType<typeof setInterval>>();

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", `http://${host}`);

    if (url.pathname === "/api/farm") {
      const payload = JSON.stringify(snapshot());
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store"
      });
      res.end(payload);
      return;
    }

    if (url.pathname === "/api/farm/stream") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-store",
        Connection: "keep-alive"
      });
      const push = () => {
        res.write(`data: ${JSON.stringify(snapshot())}\n\n`);
      };
      push();
      const timer = setInterval(push, streamIntervalMs);
      sseTimers.add(timer);
      req.on("close", () => {
        clearInterval(timer);
        sseTimers.delete(timer);
      });
      return;
    }

    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store"
    });
    res.end(farmHtml());
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      const address = server.address();
      const actualPort = typeof address === "object" && address ? address.port : port;
      resolve({
        server,
        port: actualPort,
        url: `http://${host}:${actualPort}`,
        close: () =>
          new Promise<void>((done) => {
            for (const timer of sseTimers) clearInterval(timer);
            sseTimers.clear();
            server.close(() => done());
          })
      });
    });
  });
}
