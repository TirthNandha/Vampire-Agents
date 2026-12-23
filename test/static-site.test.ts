import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeJsonAtomic } from "../src/state/atomic.js";
import { exportStaticDashboard } from "../src/static-site.js";
import { createRunLog } from "../src/tools/log.js";

const sampleConfig = (repo: string) => ({
  target: {
    repo,
    path: "./target",
    baseBranch: "main",
    sonarProjectKey: repo.replace("/", "_")
  },
  budgets: { maxNightUsd: 20, maxItemUsd: 1 },
  limits: { fixAttempts: 3, gateTimeoutMinutes: 20, tirionTimeoutSeconds: 1200 }
});

describe("exportStaticDashboard", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "nightshift-static-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("bundles a static dashboard site with snapshots, crew routes and morning reports without leaking keys", () => {
    writeJsonAtomic(join(dir, "nightshift.config.json"), sampleConfig("TirthNandha/express-nightshift"));
    writeJsonAtomic(join(dir, "nightshift.excalidraw.config.json"), sampleConfig("TirthNandha/excalidraw"));
    writeJsonAtomic(join(dir, "nightshift.empty.config.json"), sampleConfig("TirthNandha/no-runs-yet"));

    const expLog = createRunLog({ runsDir: join(dir, "runs"), night: "2026-12-20" });
    expLog.write({ kind: "START", message: "new night" });
    expLog.write({ kind: "END", message: "night finished: 1 items, $1.00 spent" });
    writeFileSync(join(dir, "runs", "2026-12-20", "morning-report.html"), "<h1>Express Report</h1>");
    writeFileSync(join(dir, "runs", "2026-12-20", "morning-report.md"), "# Express Report\n");
    writeFileSync(join(dir, "runs", "2026-12-20", "morning-report.png"), "PNG");

    const excRuns = join(dir, "runs", "TirthNandha__excalidraw");
    const excLog = createRunLog({ runsDir: excRuns, night: "2026-12-22" });
    excLog.write({ kind: "START", message: "new night" });
    // Night directory without morning-report.html exercises the missing-report branch
    mkdirSync(join(excRuns, "2026-12-22"), { recursive: true });
    mkdirSync(join(dir, ".omega"), { recursive: true });
    writeFileSync(join(dir, ".omega", "studio.key"), "local-secret");

    const res = exportStaticDashboard({
      cwd: dir,
      env: { FI_API_KEY: "fi_secret_1", FI_SECRET_KEY: "fi_secret_2" }
    });
    expect(res.outDir).toBe(join(dir, "site"));
    expect(res.projects).toBe(3);
    expect(res.reports).toEqual(["reports/express-nightshift/"]);

    const indexHtml = readFileSync(join(res.outDir, "index.html"), "utf8");
    const crewHtml = readFileSync(join(res.outDir, "crew", "index.html"), "utf8");
    expect(indexHtml).toContain("const STATIC = true;");
    expect(indexHtml).toContain('const BASE_PREFIX = "./";');
    expect(crewHtml).toContain('const BASE_PREFIX = "../";');
    expect(existsSync(join(res.outDir, "farm", "index.html"))).toBe(true);
    expect(existsSync(join(res.outDir, ".nojekyll"))).toBe(true);

    // Inline scripts in both static HTML pages must be syntactically valid JavaScript
    for (const html of [indexHtml, crewHtml]) {
      const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] as string);
      expect(scripts.length).toBeGreaterThan(0);
      scripts.forEach((code) => expect(() => new Function(code)).not.toThrow());
    }

    const snapRaw = readFileSync(join(res.outDir, "api", "dashboard.json"), "utf8");
    expect(snapRaw).not.toContain("fi_secret_");
    expect(snapRaw).not.toContain("studio.key");
    const snap = JSON.parse(snapRaw) as { futureAgi: { cloudEnabled: boolean }; projects: { repo: string }[] };
    expect(snap.futureAgi.cloudEnabled).toBe(false);
    expect(snap.projects).toHaveLength(3);
    expect(existsSync(join(res.outDir, "api", "farm.json"))).toBe(true);

    // Embedded dashboard report path and standalone shareable URLs
    expect(readFileSync(join(res.outDir, "report", "nightshift.config.json.html"), "utf8")).toBe("<h1>Express Report</h1>");
    expect(readFileSync(join(res.outDir, "reports", "express-nightshift.html"), "utf8")).toBe("<h1>Express Report</h1>");
    expect(readFileSync(join(res.outDir, "reports", "express-nightshift", "index.html"), "utf8")).toBe("<h1>Express Report</h1>");
    expect(readFileSync(join(res.outDir, "reports", "express-nightshift.md"), "utf8")).toBe("# Express Report\n");
    expect(readFileSync(join(res.outDir, "reports", "express-nightshift.png"), "utf8")).toBe("PNG");
  });
});
