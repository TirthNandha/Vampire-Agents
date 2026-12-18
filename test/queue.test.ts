import { describe, expect, it } from "vitest";
import { buildQueue, itemId, rankQueue, runtimeJump, type QueueItem } from "../src/queue.js";
import type { ScoutedPackage } from "../src/tools/audit.js";

const advisory = (range: string) => ({ title: "t", url: "u", severity: "high", range });

const pkg = (name: string, versions: string[], releases: string[], over: Partial<ScoutedPackage> = {}): ScoutedPackage => ({
  name,
  shipped: true,
  direct: true,
  advisories: [],
  through: [],
  copies: versions.map((version, index) => ({ path: `node_modules/${index}/${name}`, version })),
  chains: [],
  releases,
  ...over
});

const build = (packages: ScoutedPackage[], engines: Record<string, string> = {}, failures: string[] = []) =>
  buildQueue(
    { nodeEngine: ">= 0.10.0", packages },
    { node: "v22.24.0", engineOf: async (name, version) => engines[`${name}@${version}`], baselineFailures: failures }
  );

describe("buildQueue", () => {
  it.each([
    ["1.0.0", ["1.0.0", "2.0.0"]],
    ["0.4.0", ["0.4.0", "0.7.0"]],
    ["0.0.3", ["0.0.3", "0.0.4"]]
  ])("parks %s when only a new major is newer", async (version, releases) => {
    const { items, parked } = await build([pkg("a", [version], releases)]);
    expect(items).toEqual([]);
    expect(parked).toEqual([{ name: "a", shipped: true, from: version, reason: "only a new major version is newer" }]);
  });

  it("takes the newest release within the major", async () => {
    const { items } = await build([pkg("@s/a", ["0.4.1"], ["0.4.1", "0.4.2", "0.4.3", "0.5.0", "0.4.4-beta.1"])]);
    expect(items[0]).toMatchObject({ id: "s-a-0.4.3", branch: "nightshift/s-a-0.4.3", from: "0.4.1", to: "0.4.3" });
  });

  it("skips a newer release that is itself vulnerable", async () => {
    const target = pkg("qs", ["6.7.0"], ["6.7.0", "6.8.0", "6.9.0"], {
      severity: "high",
      advisories: [advisory("<6.8.0"), advisory(">=6.9.0")]
    });
    const { items } = await build([target]);
    expect(items[0]?.copies).toEqual([{ path: "node_modules/0/qs", from: "6.7.0", to: "6.8.0" }]);
  });

  it("parks a security fix when any vulnerable copy would need a new major", async () => {
    const target = pkg("m", ["0.0.8", "1.2.0"], ["0.0.8", "1.2.0", "1.2.6"], {
      severity: "critical",
      advisories: [advisory("<1.2.6")]
    });
    const { parked } = await build([target]);
    expect(parked[0]?.reason).toBe("no fix for 0.0.8 without a new major version");
  });

  it("leaves copies that are not vulnerable alone", async () => {
    const target = pkg("m", ["1.2.0", "2.0.0"], ["1.2.0", "1.2.6", "2.0.0", "2.1.0"], {
      severity: "low",
      advisories: [advisory("<1.2.6")]
    });
    const { items } = await build([target]);
    expect(items[0]?.copies).toHaveLength(1);
  });

  it("says when a package is only fixed through a dependency, and drops one with nothing newer", async () => {
    const { items, parked } = await build([
      pkg("glob", ["7.0.0"], ["7.0.0"], { severity: "low", through: ["minimatch"] }),
      pkg("done", ["1.0.0"], ["1.0.0", "2.0.0-rc.1"])
    ]);
    expect(items).toEqual([]);
    expect(parked.map((entry) => [entry.name, entry.reason])).toEqual([["glob", "only fixed through minimatch"]]);
  });

  it("parks a runtime jump", async () => {
    const { parked } = await build([pkg("a", ["1.0.0"], ["1.0.0", "1.1.0"])], { "a@1.1.0": ">=18" });
    expect(parked[0]?.reason).toContain("the project supports >= 0.10.0");
  });

  it("puts the wording item in for baseline failures", async () => {
    const { items } = await build([], {}, ["one", "two"]);
    expect(items).toMatchObject([{ id: "express-json-wording", kind: "wording", from: "2 failing tests" }]);
  });
});

describe("runtimeJump", () => {
  const base = { current: ">=0.6", project: ">= 0.10.0", node: "v22.24.0", shipped: true };

  it.each([undefined, "not a range", ">=0.6", ">= 0.8.0"])("allows %s", (next) => {
    expect(runtimeJump({ ...base, next })).toBeUndefined();
  });

  it("parks a release that cannot run on the tested Node, shipped or not", () => {
    expect(runtimeJump({ ...base, next: "<20", shipped: false })).toContain("the crew tests on v22.24.0");
  });

  it("lets a development tool raise its floor", () => {
    expect(runtimeJump({ ...base, next: ">=12", shipped: false })).toBeUndefined();
  });

  it("does not blame a release for a floor it already had", () => {
    expect(runtimeJump({ ...base, current: ">=12", next: ">=12" })).toBeUndefined();
  });

  it("parks a raised floor when the project names none", () => {
    expect(runtimeJump({ ...base, current: undefined, project: undefined, next: ">=4" })).toContain("every version");
  });
});

describe("rankQueue", () => {
  const item = (name: string, over: Partial<QueueItem>): QueueItem => ({
    id: itemId(name, "1"),
    kind: "upgrade",
    name,
    from: "0",
    to: "1",
    branch: "b",
    shipped: true,
    direct: true,
    advisories: [],
    through: [],
    chains: [],
    copies: [],
    ...over
  });

  it("orders by reachability, then severity, then name", () => {
    const items = [
      item("outdated", {}),
      item("dev", { severity: "critical", shipped: false }),
      item("unused", { severity: "critical" }),
      item("minor", { severity: "low" }),
      item("zeta", { severity: "high" }),
      item("alpha", { severity: "high" }),
      item("worst", { severity: "critical" }),
      item("wording", { kind: "wording", shipped: false })
    ];
    const ranked = rankQueue(items, { "unused-1": "not_reachable", "minor-1": "reachable" });
    expect(ranked.map((entry) => entry.name)).toEqual([
      "wording",
      "worst",
      "alpha",
      "zeta",
      "minor",
      "unused",
      "dev",
      "outdated"
    ]);
  });

  it("works without verdicts", () => {
    expect(rankQueue([item("b", { severity: "odd" }), item("a", { severity: "odd" })]).map((e) => e.name)).toEqual(["a", "b"]);
  });
});
