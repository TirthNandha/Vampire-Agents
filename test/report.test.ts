import { liveOrScripted } from "@future-agi/omega-core/testing";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildReport, greeting, handoverCard, shiftNote, toEmailHtml, toHtml, toMarkdown, type ReportInput } from "../src/agents/reporter.js";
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
    for (const title of [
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
    // The evidence sits in the item's card, so the summary line stays short
    expect(text).toContain("  - **Tirion Fixer**: repaired the break in 2 attempts");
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

  it("opens with a handover card, what went wrong first, every count linked or from the facts", () => {
    const night: ReportInput = { ...input, events: [...input.events, event("BUDGET-STOP")] };
    const card = toMarkdown(buildReport(night)).split("\n## ")[0] as string;
    expect(card).toContain("Good morning. While you slept, the gang worked through 4 of the 1 packages on tonight's list.");
    const lines = card.split("\n").filter((line) => line.startsWith("- "));
    expect(lines).toEqual([
      "- **2 need your signature**: [b #2](https://github.com/o/r/pull/2); 1 major upgrade to plan by hand",
      "- **1 wouldn't behave**: c. Parked, nothing pushed.",
      "- **Unplugged 1 time**: the power died mid-shift; the gang came back and skipped the work already done.",
      "- **1 ready to merge**: [a #1](https://github.com/o/r/pull/1)",
      "- **SonarQube**: 1 of 1 pull request cleared the quality gate.",
      "- **$1.50 of $10.00** spent, then the money ran out and we started no new work. Nothing merged without you."
    ]);
    expect(unbackedClaims(card)).toEqual([]);

    // More than three names fold into a count; a blocked gate and no risky upgrade read plainly
    const many = ["p", "q", "r", "s"].map((id, i) => state(id, "needs_human", { pr: pr(i + 10), gate: { status: "ERROR", failed: [] } }));
    const busy = handoverCard({ ...input, states: many, queue: { items: [], parked: [] }, events: [] });
    expect(toMarkdown(buildReport({ ...input, states: many, queue: { items: [], parked: [] }, events: [] }))).toContain(
      "[r #12](https://github.com/o/r/pull/12), +1 more"
    );
    expect(busy).toHaveLength(4);
    expect(busy[2]).toEqual([{ strong: "SonarQube" }, ": 0 of 4 pull requests cleared the quality gate, 4 stopped."]);
    expect(handoverCard({ ...input, states: [], events: [] })[0]).toEqual([{ strong: "1 need your signature" }, ": 1 major upgrade to plan by hand"]);

    const quiet = { ...input, states: [], queue: { items: [], parked: [] }, events: [] };
    expect(greeting(quiet)).toBe("Good morning. A quiet night: the gang found nothing to fix.");
    expect(handoverCard(quiet).map((line) => line[0])).toEqual([{ strong: "0 ready to merge" }, { strong: "$1.50 of $10.00" }]);
  });

  it("tells the night as a Friends episode, after the card and before the items", () => {
    const text = toMarkdown(buildReport(input));
    expect(text).toContain("## The One Where Someone Pulled the Plug");
    expect(text.indexOf("## The One")).toBeLessThan(text.indexOf("## Needs you"));
    expect(text).toContain('6. **MORNING AT THE COFFEE SHOP.** Rachel: "Wait. Did anyone merge anything?" Chandler: "NO! 2 need your signature. We\'re going to bed."');
    const html = toHtml(buildReport(input));
    expect(html).toContain('<section class="episode">');
    expect(html).toContain("Patrick+Hand");
    expect(unbackedClaims(text)).toEqual([]);
  });

  it("folds the not-urgent list behind one line", () => {
    const html = toHtml(buildReport(input));
    expect(html).toContain('<details class="case-card"><summary>1 package that can wait');
    expect(html).toContain('<details class="case-card" open>');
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

    it("writes the page, the Markdown and the comic picture, posts the short card, and survives a failing webhook", async () => {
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
      // A PNG starts with these eight bytes
      expect(readFileSync(file.replace(".md", ".png")).subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      expect(post).toHaveBeenCalledOnce();
      const [, message, , image] = post.mock.calls[0] as [string, string, unknown, { png: Buffer; alt: string }];
      expect(message).toContain("**Items:** 2 need you · 1 ready to merge · 1 tried and failed · 1 unfinished · 1 not urgent");
      expect(message).not.toContain("## Needs you");
      expect(image.alt).toMatch(/^The One With the Break\. 1\. Ross counted the suspects: Ross says: /);
      expect(readFileSync(runLog.textFile, "utf8")).toContain("webhook failed: down");
    });

    it("emails the report with the comic as an inline picture, and a failed email does not fail the night", async () => {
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
      const [, subject, text, html, , image] = sendEmail.mock.calls[1] as [unknown, string, string, string, unknown, { png: Buffer }];
      expect(subject).toBe("Shift handover 2026-12-19");
      expect(text).toContain("## The One With the Break");
      expect(html).toContain('color:#263D5B">Night stats</h2>');
      expect(html).toContain('<img src="cid:episode"');
      // Gmail drops a whole <style> block and cannot fold, so every style sits on its element
      for (const missing of ["<svg", "<style", "<details", "var(--", "class="]) expect(html).not.toContain(missing);
      expect(html).toContain('<span style="color:#DC2626;font-size:12px">&#9679;</span>');
      expect(html).toContain("1 package that can wait</strong> (development only, or no fix without a new major): dev 1 (low)");
      expect(html).toContain('<h2 style="margin:32px 0 12px;padding-bottom:6px;border-bottom:2px dashed #49B6E5;');
      const empty = buildReport({ ...input, states: [], queue: { items: [], parked: [] }, events: [], note: "Quiet." });
      expect(toEmailHtml(empty, { src: "cid:x", alt: "" })).toContain('<p style="margin:0">Nothing.</p>');
      expect(toEmailHtml(empty, { src: "cid:x", alt: "" })).toContain(">Quiet.</p>");
      expect(html).toContain('<a href="https://github.com/o/r/pull/1" style="color:#263D5B;');
      expect(image.png.length).toBeGreaterThan(1000);
    });

    it("sends the email through Resend, and reads its settings from the environment", async () => {
      const seen: { url: string; headers: Record<string, string>; body: { to: string[]; html: string; text: string; attachments?: unknown } }[] = [];
      const request: Fetch = async (url, init) => (seen.push({ url, headers: init.headers, body: JSON.parse(init.body as string) }), { ok: seen.length < 2, status: 403 });
      const settings = { apiKey: "k", to: "a@b.c, d@e.f,", from: "x <y@z.d>" };
      await emailReport(settings, "s", "md", "<p>h</p>", request);
      expect(seen[0]).toMatchObject({
        url: "https://api.resend.com/emails",
        headers: { Authorization: "Bearer k" },
        body: { to: ["a@b.c", "d@e.f"], html: "<p>h</p>", text: "md" }
      });
      expect(seen[0]?.body.attachments).toBeUndefined();
      await expect(emailReport(settings, "s", "md", "h", request, { png: Buffer.from("png"), alt: "a" })).rejects.toThrow("Resend answered 403");
      expect(seen[1]?.body.attachments).toEqual([{ filename: "episode.png", content: "cG5n", content_type: "image/png", content_id: "episode" }]);
      expect(emailSettings({ RESEND_API_KEY: "k" })).toBeUndefined();
      expect(emailSettings({ REPORT_EMAIL_TO: "a@b.c" })).toBeUndefined();
      expect(emailSettings({ RESEND_API_KEY: "k", REPORT_EMAIL_TO: "a@b.c" })).toEqual({
        apiKey: "k",
        to: "a@b.c",
        from: "Vampire Agents <onboarding@resend.dev>"
      });
    });

    it("posts in each service's shape, cut at a line break, with the picture attached on Discord", async () => {
      const bodies: (string | FormData)[] = [];
      const heads: Record<string, string>[] = [];
      const request: Fetch = async (_url, init) => (bodies.push(init.body), heads.push(init.headers), { ok: bodies.length < 4, status: 500 });
      await postReport("https://discord.com/api/webhooks/1/a", "x".repeat(3000), request);
      await postReport("https://hooks.slack.com/services/a", "hi", request, { png: Buffer.from("png"), alt: "a" });
      expect(JSON.parse(bodies[0] as string)).toMatchObject({ flags: 4, allowed_mentions: { parse: [] } });
      expect(JSON.parse(bodies[0] as string).content.length).toBeLessThan(2000);
      // Slack's incoming webhooks take text only
      expect(JSON.parse(bodies[1] as string)).toEqual({ text: "hi" });

      await postReport("https://discord.com/api/webhooks/1/a", `${"line\n".repeat(500)}[a link](https://x)`, request, { png: Buffer.from("png"), alt: "alt" });
      const form = bodies[2] as FormData;
      expect(heads[2]).toEqual({});
      const payload = JSON.parse(form.get("payload_json") as string);
      expect(payload.content.endsWith("line\n…")).toBe(true);
      expect(payload.attachments).toEqual([{ id: 0, filename: "episode.png", description: "alt" }]);
      const file = form.get("files[0]") as File;
      expect(file.name).toBe("episode.png");
      expect(file.type).toBe("image/png");
      await expect(postReport("https://hooks.slack.com/services/a", "hi", request)).rejects.toThrow("answered 500");
    });
  });
});
