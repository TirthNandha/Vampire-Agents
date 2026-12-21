import { liveOrScripted } from "@future-agi/omega-core/testing";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { awards, briefSummary, buildReport, shiftNote, tagline, toHtml, toMarkdown, type ReportInput } from "../src/agents/reporter.js";
import { openBudget } from "../src/budget.js";
import type { QueueItem } from "../src/queue.js";
import { createNightReport, emailReport, emailSettings, postReport, tonight, type Fetch } from "../src/report/night-report.js";
import { acceptNote, noteRejection, unbackedClaims } from "../src/report/validate.js";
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
    // Needs you holds the pull request and the risky upgrade, so the headline counts both
    expect(text).toContain("**1 PR ready, 2 need your decision, 1 parked. Nothing was merged without you.**");
    for (const title of [
      "While you were asleep (the 30-second brief)",
      "Tonight's cast",
      "Ready to merge",
      "Needs you",
      "Tried and failed",
      "Unfinished",
      "Not urgent",
      "Night stats"
    ]) {
      expect(text).toContain(`## ${title}`);
    }
    expect(text).toContain("[CI passed and gate OK](https://github.com/o/r/pull/1/checks)");
    expect(text).toContain("read the changed test lines");
    expect(text).toContain("risky 1 (high): major. Suggested: plan this upgrade by hand");
    expect(text).toContain("dev 1 (low): major (never ships)");
    expect(text).toContain("; Tirion fixed the break in 2 attempts");
    expect(text).not.toContain("Tirion fixed the break in 3");
    expect(text).toContain("(3 Tirion attempts)");
    expect(text).toContain("1 restart survived, 1 item picked up again after being cut off");
    expect(text).toContain("4 Tirion runs, $1.50 of $10.00 spent");
    // A claim with no link is reworded
    expect(text).toContain("lint reported ok");
    expect(text).not.toContain("## Runtime health");
    expect(unbackedClaims(text)).toEqual([]);

    const withEol = toMarkdown(
      buildReport({
        ...input,
        queue: { ...input.queue, runtimeHealth: ["package.json#engines.node includes Node >= 0.10.0 (Node 0.10 reached end-of-life)"] }
      })
    );
    expect(withEol).toContain("## Runtime health");
    expect(withEol).toContain("[endoflife.date](https://endoflife.date/nodejs)");
    expect(unbackedClaims(withEol)).toEqual([]);
  });

  it("casts each role from the night's facts only", () => {
    const night: ReportInput = {
      ...input,
      states: [
        ...input.states,
        state("e", "parked", {
          triage: "not needed: development dependency only: it never ships",
          tests: { ok: true, summary: "9/9 passing" } as NonNullable<ItemState["tests"]>
        }),
        state("f", "needs_human", { pr: pr(3), ci: "failure", triage: "not_reachable: never called" })
      ],
      queue: { ...input.queue, parked: [...input.queue.parked, { name: "send", from: "1", shipped: true, severity: "low", reason: "major; Triage: plan it" }] },
      events: [...input.events, event("BUDGET-STOP")]
    };
    const text = toMarkdown(buildReport(night));
    expect(text).toContain('**The Scout** (Samuel L. Jackson — fed-up night-commander detective): "Enough is enough! 4 suspects walked into my office tonight. 3 could not be upgraded');
    expect(text).toContain("**Triage** (Jenna Ortega — deadpan gothic analyst)");
    expect(text).toContain("1 looked dangerous but never get called. 1 only work in development");
    expect(text).toContain("1 were above my pay grade");
    expect(text).toContain("2 came back broken");
    expect(text).toContain("I solve problems. Fixed 1 of 2. The other 1 beat me");
    expect(text).toContain("I also cleaned up 1 SonarQube issue.");
    expect(text).toContain("**The Gatekeeper** (Meryl Streep — icy editor-in-chief on the bridge)");
    expect(text).toContain("3 pull requests came to my bridge. 1 crossed");
    expect(text).toContain("1: you shall not pass — that's all. 2 never heard back");
    expect(text).toContain("**The Accountant** (Margot Robbie — glamorous Wall-Street CFO)");
    expect(text).toContain("$1.50 of $10.00 went on models; the other $8.50 is still yours. Then the money ran out");
    expect(text).toContain("Killed 1 time tonight");
    expect(toHtml(buildReport(night))).toContain("<strong>The Gatekeeper</strong>");
    expect(toHtml(buildReport(night))).toContain('<details class="case-card" open>');
    expect(unbackedClaims(text)).toEqual([]);

    // A quiet night keeps the cast small and still honest
    const quiet = toMarkdown(buildReport({ ...input, states: [], queue: { items: [], parked: [] }, events: [] }));
    expect(quiet).not.toContain("The Scout");
    expect(quiet).not.toContain("The Gatekeeper");
    expect(quiet).toContain("**The Accountant**");
  });

  it("opens with a tagline, 6 basic-number tiles, the 30-second brief, and deep-dive item details", () => {
    const text = toMarkdown(buildReport(input));
    // A restart is the story of the night
    expect(text).toContain("_In a world where the power cord is only a suggestion, one crew refused to stay dead._");
    expect(text).toContain(
      "**1** ready for you · **2** need your decision · **1** parked · **4** of 1 queued handled · **1** advisories in ready PRs · **$1.50** of $10.00 spent"
    );
    expect(briefSummary(input)).toHaveLength(6);
    expect(text).toContain("**Packages updated & ready**: 1 pull request cleared CI and SonarQube (a).");
    expect(text).toContain("**Crash & resume log**: process stopped and resumed 1 time");
    expect(text).toContain("  - **Scope**:");
    expect(text).toContain("  - **Your move**: read the changed test lines in the PR comment, then merge or close");
    expect(text).toContain(
      "**Best Picture**: a 1 -> 2, a high advisory now one merge away from history. [PR #1](https://github.com/o/r/pull/1)"
    );
    expect(text).toContain("**Most Dramatic Exit**: c, who stormed off set: tests <still> fail");
    expect(text).toContain("**Lifetime Achievement**: the SonarQube quality gate, which judged 1 pull request and found nothing to complain about.");
    // b was broken by its upgrade and fixed by Tirion
    expect(text).toContain("**Best Comeback**: b, broken by its own upgrade and put back together by Tirion in 2 attempts.");
    expect(text).not.toContain("Glow-Up");
    expect(unbackedClaims(text)).toEqual([]);
    const html = toHtml(buildReport(input));
    expect(html).toContain('<p class="tagline">');
    expect(html).toContain('<div class="tile"><b>$1.50</b><span>of $10.00 spent</span></div>');
  });

  it("picks the tagline that fits and awards a comeback, a glow-up and a stopped gate", () => {
    const calm = { ...input, events: [event("START", "new night")] };
    const comeback = state("g", "ready", { from: "4.0.14", to: "4.7.10", fixAttempts: 3, pr: pr(9), gate: { status: "ERROR", failed: [] } });
    const text = toMarkdown(buildReport({ ...calm, states: [...calm.states, comeback] }));
    // Counted like the headline: the pull request and the risky upgrade both need you
    expect(text).toContain("They patched 2 while you slept and saved you 2 of the juicy decisions. You're welcome.");
    expect(text).toContain("**Best Comeback**: g, broken by its own upgrade and put back together by Tirion in 3 attempts.");
    expect(text).toContain("**Biggest Glow-Up**: g jumped 7 minor versions in one night");
    expect(text).toContain("judged 2 pull requests and stopped 1 at the door.");

    const only = (states: ItemState[]) => tagline({ ...calm, queue: { items: [], parked: [] }, states });
    expect(only([])).toContain("the void had no advisories");
    expect(only([state("x", "parked")])).toContain("director's cut");
    const tie = toMarkdown(buildReport({ ...calm, states: [state("a", "ready", { from: "1.0.0", to: "1.5.0" }), state("m", "ready", { from: "1.9.1", to: "1.12.1" })] }));
    // The winner of Best Picture leaves the Glow-Up to the next one
    expect(tie).toContain("**Biggest Glow-Up**: m jumped 3 minor versions");
    expect(only([state("x", "ready"), state("y", "ready")])).toBe("2 pull requests ready, zero merged behind your back, and one insufferably smug crew.");
    expect(awards({ ...calm, states: [] })).toEqual([]);
    expect(toMarkdown(buildReport({ ...calm, states: [] }))).not.toContain("Awards of the night");
  });

  it("says when nothing broke", () => {
    const calm = toMarkdown(buildReport({ ...input, states: [input.states[0] as ItemState] }));
    expect(calm).toContain("Nothing broke. Frankly, I'm a little disappointed — I brought popcorn.");
    expect(calm).toContain("I solve problems. I also cleaned up 1 SonarQube issue.");
  });

  it("names the checks a ready PR did not count because they already fail on the base branch", () => {
    const ready = input.states[0] as ItemState;
    const one = toMarkdown(buildReport({ ...input, states: [{ ...ready, ciIgnored: ["cargo-deny"] }] }));
    expect(one).toContain("CI passed and gate OK, not counting a check that already fails on the base branch (cargo-deny)");
    const two = toMarkdown(buildReport({ ...input, states: [{ ...ready, ciIgnored: ["cargo-deny", "fmt"] }] }));
    expect(two).toContain("not counting 2 checks that already fail on the base branch (cargo-deny, fmt)");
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

    it("takes the agent's note, retries once on a guardrail slip, or drops it if it cannot have one", async () => {
      expect(noteRejection("99 problems", "3 items")).toContain("99");
      await expect(shiftNote(input, agent("A calm night."), budget())).resolves.toBe("A calm night.");
      await expect(shiftNote(input, agent("Everything passed!"), budget())).resolves.toBeUndefined();
      const twoTurn = liveOrScripted({
        scripted: { id: "reporter", turns: [() => ({ content: "Everything passed!" }), () => ({ content: "Chaos reigned, yet 1 survived." })] },
        env: {}
      });
      const retryAgent = {
        model: Object.assign(twoTurn, { honorsMaxOutputTokens: true, hardBudget: { estimateInputTokens: () => 100 } }),
        priceTable: { [twoTurn.id]: { inputPerMillionUsd: 1, outputPerMillionUsd: 1 } }
      };
      await expect(shiftNote(input, retryAgent, budget())).resolves.toBe("Chaos reigned, yet 1 survived.");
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

    it("emails the report, and a failed email does not fail the night", async () => {
      const sendEmail = vi.fn().mockRejectedValueOnce(new Error("Resend answered 403")).mockResolvedValue(undefined);
      const runLog = log();
      const report = createNightReport({
        runsDir: dir,
        date: "2026-12-19",
        budget: budget(),
        log: runLog,
        email: { apiKey: "k", to: "a@b.c", from: "x <y@z.d>" },
        sendEmail
      });
      await report(input.states, input.queue);
      expect(readFileSync(runLog.textFile, "utf8")).toContain("email failed: Resend answered 403");
      await report(input.states, input.queue);
      expect(sendEmail).toHaveBeenCalledTimes(2);
      expect(sendEmail.mock.calls[1]?.[1]).toBe("Shift handover 2026-12-19");
      expect(sendEmail.mock.calls[1]?.[3]).toContain("<h2>Night stats</h2>");
    });

    it("sends the email through Resend, and reads its settings from the environment", async () => {
      const seen: { url: string; headers: Record<string, string>; body: { to: string[]; html: string; text: string } }[] = [];
      const request: Fetch = async (url, init) => (seen.push({ url, headers: init.headers, body: JSON.parse(init.body) }), { ok: seen.length < 2, status: 403 });
      const settings = { apiKey: "k", to: "a@b.c, d@e.f,", from: "x <y@z.d>" };
      await emailReport(settings, "s", "md", "<p>h</p>", request);
      expect(seen[0]).toMatchObject({
        url: "https://api.resend.com/emails",
        headers: { Authorization: "Bearer k" },
        body: { to: ["a@b.c", "d@e.f"], html: "<p>h</p>", text: "md" }
      });
      await expect(emailReport(settings, "s", "md", "h", request)).rejects.toThrow("Resend answered 403");
      expect(emailSettings({ RESEND_API_KEY: "k" })).toBeUndefined();
      expect(emailSettings({ REPORT_EMAIL_TO: "a@b.c" })).toBeUndefined();
      expect(emailSettings({ RESEND_API_KEY: "k", REPORT_EMAIL_TO: "a@b.c" })).toEqual({
        apiKey: "k",
        to: "a@b.c",
        from: "Night Shift <onboarding@resend.dev>"
      });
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
