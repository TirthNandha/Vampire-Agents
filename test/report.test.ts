import { liveOrScripted } from "@future-agi/omega-core/testing";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildReport, shiftNote, toHtml, toMarkdown, type ReportInput } from "../src/agents/reporter.js";
import { openBudget } from "../src/budget.js";
import type { QueueItem } from "../src/queue.js";
import { createNightReport, postReport, tonight, type Fetch } from "../src/report/night-report.js";
import { acceptNote, unbackedClaims } from "../src/report/validate.js";
import { createRunLog, type LogEvent } from "../src/tools/log.js";
import type { ItemState } from "../src/workflows/item.js";

const pr = (n: number) => ({ number: n, url: `https://github.com/o/r/pull/${n}`, isDraft: true });
const state = (id: string, status: ItemState["status"], over: Partial<ItemState> = {}): ItemState => ({
  id,
  name: id,
  from: "1",
  to: "2",
  status,
  ...over
});
const item = {
  id: "a",
  severity: "high",
  shipped: true,
  advisories: [{ url: "https://github.com/advisories/x" }]
} as QueueItem;
const event = (kind: LogEvent["kind"], message = ""): LogEvent => ({ at: "2026-12-19T01:00:00+05:30", kind, message });

const input: ReportInput = {
  states: [
    state("a", "ready", {
      pr: pr(1),
      ci: "success",
      gate: { status: "OK", failed: [] },
      tests: { ok: true, summary: "9/9 passing" } as NonNullable<ItemState["tests"]>,
      sonarFixed: ["x"]
    }),
    state("b", "needs_human", { pr: pr(2), reason: "it changes what existing tests expect", fixAttempts: 2 }),
    state("c", "parked", { reason: "tests <still> fail; lint passed", fixAttempts: 3 }),
    state("d", "running")
  ],
  queue: {
    items: [item],
    parked: [
      { name: "risky", from: "1", shipped: true, severity: "high", reason: "major" },
      { name: "dev", from: "1", shipped: false, severity: "low", reason: "major" }
    ]
  },
  events: [event("START", "new night"), event("RESUME"), event("RETRY"), event("END")],
  spentUsd: 1.5,
  capUsd: 10,
  tirionRuns: 4
};

describe("morning report", () => {
  it("has every section, with evidence and advice", () => {
    const text = toMarkdown(buildReport(input));
    expect(text).toContain("**1 PR ready, 1 need your decision, 1 parked. Nothing was merged without you.**");
    for (const title of ["Ready to merge", "Needs you", "Tried and failed", "Unfinished", "Not urgent", "Night stats"]) {
      expect(text).toContain(`## ${title}`);
    }
    expect(text).toContain("[CI passed and gate OK](https://github.com/o/r/pull/1/checks)");
    expect(text).toContain("read the changed test lines");
    expect(text).toContain("risky 1 (high): major. Suggested: plan this upgrade by hand");
    expect(text).toContain("dev 1 (low): major (never ships)");
    expect(text).toContain("; Tirion fixed the break in 2 attempts");
    expect(text).not.toContain("Tirion fixed the break in 3");
    expect(text).toContain("(3 Tirion attempts)");
    expect(text).toContain("1 restart survived");
    expect(text).toContain("4 Tirion runs, $1.50 of $10.00 spent");
    // A claim with no link is reworded
    expect(text).toContain("lint reported ok");
    expect(unbackedClaims(text)).toEqual([]);
  });

  it.each([
    ["the quality gate failed", "SonarQube issues"],
    ["CI failed", "open the CI run"],
    ["gave no result", "rerun CI"],
    ["odd", "look at the PR"]
  ])("advises on %s", (reason, advice) => {
    const report = buildReport({ ...input, states: [state("b", "needs_human", { reason })] });
    expect(toMarkdown(report)).toContain(advice);
  });

  it("says when there is nothing, and escapes the HTML page", () => {
    const empty = buildReport({ ...input, states: [], queue: { items: [], parked: [] }, events: [] });
    expect(toMarkdown(empty)).toContain("Nothing.");
    expect(toHtml(empty)).toContain("<p>Nothing.</p>");
    const html = toHtml(buildReport({ ...input, note: "<b>hi</b>" }));
    expect(html).toContain("tests &lt;still&gt; fail");
    expect(html).toContain("&lt;b&gt;hi");
    expect(html).toContain('<a href="https://github.com/o/r/pull/1">PR #1</a>');
  });

  it("accepts a note that is only colour", () => {
    expect(acceptNote("Quiet night:\n 3 to review.", "3 items")).toBe("Quiet night: 3 to review.");
    for (const bad of ["", "x".repeat(601), "All passed", "see https://x", "99 problems", "[link]"]) {
      expect(acceptNote(bad, "3 items")).toBeUndefined();
    }
  });

  it("keeps only tonight's events", () => {
    const events = [event("START", "new night"), event("END"), event("START", "new night"), event("STEP")];
    expect(tonight(events)).toHaveLength(2);
    expect(tonight([event("STEP")])).toHaveLength(1);
  });

  describe("on disk", () => {
    let dir: string;
    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), "nightshift-report-"));
    });
    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    const agent = (content: string) => {
      const scripted = liveOrScripted({ scripted: { id: "reporter", turns: [() => ({ content })] }, env: {} });
      const model = Object.assign(scripted, {
        honorsMaxOutputTokens: true,
        hardBudget: { estimateInputTokens: () => 100 }
      });
      return { model, priceTable: { [model.id]: { inputPerMillionUsd: 1, outputPerMillionUsd: 1 } } };
    };
    const budget = () => openBudget({ file: join(dir, "budget.json"), caps: { maxNightUsd: 10, maxItemUsd: 1 } });
    const log = () => createRunLog({ runsDir: dir, night: "2026-12-19" });

    it("takes the agent's note, or none if it cannot have one", async () => {
      await expect(shiftNote(input, agent("A calm night."), budget())).resolves.toBe("A calm night.");
      await expect(shiftNote(input, agent("Everything passed!"), budget())).resolves.toBeUndefined();
      const broke = budget();
      broke.recordTirion("morning-report", 1);
      await expect(shiftNote(input, agent("x"), broke)).resolves.toBeUndefined();
    });

    it("writes both files and posts, and survives a failing webhook", async () => {
      const post = vi.fn().mockRejectedValue(new Error("down"));
      const runLog = log();
      const report = createNightReport({
        runsDir: dir,
        date: "2026-12-19",
        budget: budget(),
        log: runLog,
        agent: agent("A calm night."),
        webhookUrl: "https://discord.com/api/webhooks/1/a",
        post
      });
      const file = await report(input.states, input.queue);
      expect(readFileSync(file, "utf8")).toContain("> A calm night.");
      expect(readFileSync(file.replace(".md", ".html"), "utf8")).toContain("<h2>Night stats</h2>");
      expect(post).toHaveBeenCalledOnce();
      expect(readFileSync(runLog.textFile, "utf8")).toContain("webhook failed: down");
    });

    it("posts in each service's shape", async () => {
      const bodies: string[] = [];
      const request: Fetch = async (_url, init) => (bodies.push(init.body), { ok: bodies.length < 3, status: 500 });
      await postReport("https://discord.com/api/webhooks/1/a", "x".repeat(3000), request);
      await postReport("https://hooks.slack.com/services/a", "hi", request);
      expect(JSON.parse(bodies[0] as string).content.length).toBeLessThan(2000);
      expect(JSON.parse(bodies[1] as string)).toEqual({ text: "hi" });
      await expect(postReport("https://hooks.slack.com/services/a", "hi", request)).rejects.toThrow("answered 500");
    });
  });
});
