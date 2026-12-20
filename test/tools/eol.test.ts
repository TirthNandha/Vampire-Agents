import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkNodeEol, readTargetNodeSpecs, type NodeCycle } from "../../src/tools/eol.js";

const cycles: NodeCycle[] = [
  { cycle: "22", lts: "2024-10-29", eol: "2027-04-30" },
  { cycle: "18", lts: "2022-10-25", eol: "2025-04-30" },
  { cycle: "12", lts: "2019-10-21", eol: "2022-04-30" },
  { cycle: "0.10", eol: "2016-10-31" }
];

describe("Node.js end-of-life check (endoflife.date)", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "nightshift-eol-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("extracts Node versions from package.json, .nvmrc, .travis.yml, appveyor.yml and GitHub workflows", async () => {
    writeFileSync(join(dir, "package.json"), JSON.stringify({ engines: { node: ">= 0.10.0" } }));
    writeFileSync(join(dir, ".nvmrc"), "22.24.0\n");
    writeFileSync(join(dir, ".travis.yml"), "language: node_js\nnode_js:\n  - '12.4'\n  - '22'\nscript: npm test\n");
    writeFileSync(join(dir, "appveyor.yml"), "environment:\n  matrix:\n    - nodejs_version: '18'\n");
    mkdirSync(join(dir, ".github", "workflows"), { recursive: true });
    writeFileSync(join(dir, ".github", "workflows", "ci.yml"), "steps:\n  - with:\n      node-version: 22\n");

    const specs = readTargetNodeSpecs(dir);
    expect(specs.map((s) => `${s.source}=${s.spec}`)).toEqual([
      "package.json#engines.node=>= 0.10.0",
      ".nvmrc=22.24.0",
      ".travis.yml=12.4",
      ".travis.yml=22",
      "appveyor.yml=18",
      ".github/workflows/ci.yml=22"
    ]);

    const findings = await checkNodeEol({
      dir,
      today: "2026-12-20",
      fetch: async () => ({ ok: true, status: 200, json: async () => cycles })
    });
    expect(findings).toEqual([
      "package.json#engines.node includes Node >= 0.10.0 (Node 0.10 reached end-of-life on 2016-10-31; active LTS is Node 22)",
      ".travis.yml includes Node 12.4 (Node 12 reached end-of-life on 2022-04-30; active LTS is Node 22)",
      "appveyor.yml includes Node 18 (Node 18 reached end-of-life on 2025-04-30; active LTS is Node 22)"
    ]);

    writeFileSync(join(dir, ".travis.yml"), "node_js:\n  - '0.10'\n  - '12.4'\n  - '18.1'\n");
    const collapsed = await checkNodeEol({
      dir,
      today: "2026-12-20",
      fetch: async () => ({ ok: true, status: 200, json: async () => cycles })
    });
    expect(collapsed).toContain(".travis.yml includes 3 end-of-life Node versions (0.10, 12.4, 18.1; active LTS is Node 22)");
  });

  it("returns empty when nothing is declared or when endoflife.date fails", async () => {
    await expect(checkNodeEol({ dir })).resolves.toEqual([]);
    writeFileSync(join(dir, ".nvmrc"), "18\n");
    await expect(
      checkNodeEol({
        dir,
        retries: { attempts: 1, backoffMs: 1 },
        fetch: async () => ({ ok: false, status: 503, json: async () => [] })
      })
    ).resolves.toEqual([]);
  });
});
