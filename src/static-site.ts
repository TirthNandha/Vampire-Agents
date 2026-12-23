import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Env } from "./config.js";
import { buildDashboardSnapshot, dashboardHtml, describeFutureAgi } from "./dashboard.js";
import { buildFarmSnapshot } from "./farm-data.js";

export interface StaticSiteResult {
  outDir: string;
  projects: number;
  reports: string[];
}

function repoSlug(repo: string): string {
  return repo.slice(repo.indexOf("/") + 1).replaceAll(/[^\w.-]/g, "-");
}

/**
 * Exports a self-contained static website of the dashboard and all committed morning reports
 * (HTML, PNG comic strip, and Markdown) ready for Netlify, Cloudflare Pages, Vercel or GitHub Pages.
 */
export function exportStaticDashboard(options: {
  cwd?: string;
  outDir?: string;
  env?: Env;
} = {}): StaticSiteResult {
  const { cwd = ".", outDir = join(cwd, "site"), env = {} } = options;
  rmSync(outDir, { recursive: true, force: true });
  for (const sub of ["api", "crew", "farm", "report", "reports"]) {
    mkdirSync(join(outDir, sub), { recursive: true });
  }

  const base = buildDashboardSnapshot({ cwd, env, alive: () => false });
  const snapshot = {
    ...base,
    futureAgi: { ...describeFutureAgi({}, cwd), studioKeyFile: undefined }
  };
  const farm = buildFarmSnapshot({ cwd, env, alive: () => false });

  writeFileSync(join(outDir, "api", "dashboard.json"), JSON.stringify(snapshot));
  writeFileSync(join(outDir, "api", "farm.json"), JSON.stringify(farm));
  writeFileSync(join(outDir, "index.html"), dashboardHtml("pipeline", { staticSnapshot: true, basePrefix: "./" }));
  writeFileSync(join(outDir, "crew", "index.html"), dashboardHtml("crew", { staticSnapshot: true, basePrefix: "../" }));
  writeFileSync(join(outDir, "farm", "index.html"), dashboardHtml("crew", { staticSnapshot: true, basePrefix: "../" }));
  writeFileSync(join(outDir, ".nojekyll"), "");

  const reports: string[] = [];
  for (const project of snapshot.projects) {
    if (!project.nightDate) continue;
    const srcDir = join(cwd, project.runsDir, project.nightDate);
    const htmlFile = join(srcDir, "morning-report.html");
    if (!existsSync(htmlFile)) continue;

    copyFileSync(htmlFile, join(outDir, "report", `${project.configFile}.html`));

    const slug = repoSlug(project.repo);
    const slugDir = join(outDir, "reports", slug);
    mkdirSync(slugDir, { recursive: true });
    copyFileSync(htmlFile, join(outDir, "reports", `${slug}.html`));
    copyFileSync(htmlFile, join(slugDir, "index.html"));
    for (const ext of ["png", "md"] as const) {
      const extra = join(srcDir, `morning-report.${ext}`);
      if (existsSync(extra)) {
        copyFileSync(extra, join(outDir, "reports", `${slug}.${ext}`));
      }
    }
    reports.push(`reports/${slug}/`);
  }

  return { outDir, projects: snapshot.projects.length, reports };
}
