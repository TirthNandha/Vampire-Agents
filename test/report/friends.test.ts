import { describe, expect, it } from "vitest";
import type { ReportInput } from "../../src/agents/reporter.js";
import { episode, episodeAlt, episodeHtml, episodeMarkdown, episodePng, episodeSvg } from "../../src/report/friends.js";
import type { LogEvent } from "../../src/tools/log.js";
import type { ItemState } from "../../src/workflows/item.js";

const pr = (n: number) => ({ number: n, url: `https://github.com/o/r/pull/${n}`, isDraft: true });
const state = (id: string, status: ItemState["status"], over: Partial<ItemState> = {}): ItemState => ({
  id,
  name: id,
  from: "1",
  to: "2",
  status,
  ...over
});
const event = (kind: LogEvent["kind"], at = "2026-12-19T01:00:00+05:30"): LogEvent => ({ at, kind, message: "" });
const night = (over: Partial<ReportInput> = {}): ReportInput => ({
  states: [],
  queue: { items: [], parked: [] },
  events: [event("START")],
  spentUsd: 3.04,
  capUsd: 20,
  tirionRuns: 2,
  ...over
});
const captions = (input: ReportInput) => episode(input).scenes.map((scene) => scene.caption);
const lines = (input: ReportInput) => episode(input).scenes.flatMap((scene) => scene.actors.map((a) => a.says ?? ""));

describe("Friends episode", () => {
  it("always has six panels: Ross opens, the coffee shop closes, fillers keep a quiet night full", () => {
    const quiet = night();
    expect(captions(quiet)).toEqual([
      "A quiet night",
      "Joey held the wallet",
      "Phoebe's night set",
      "A quiet stretch",
      "Monica checked the list",
      "Morning at the coffee shop"
    ]);
    expect(episode(quiet).title).toBe("The One Where Joey Didn't Share");
    expect(lines(quiet)).toContain("No suspects tonight. I'm almost disappointed.");
    expect(lines(quiet).at(-1)).toBe("NO! Nothing to sign. We're going to bed.");
    expect(lines(quiet)).toContain("0 handled. Could this night BE any more quiet?");
  });

  it("puts the trouble first and keeps the four biggest moments", () => {
    const input = night({
      states: [
        state("nanoid", "parked", { fixAttempts: 3, reason: "draft-pr failed: git push refused" }),
        state("vite", "needs_human", { pr: pr(2), reason: "CI failed on the PR", fixAttempts: 1, gate: { status: "ERROR", failed: [] } })
      ],
      queue: { items: [{ id: "x" } as never], parked: [{ name: "react", from: "1", shipped: true, severity: "high", reason: "major" }] },
      events: [event("START"), event("RESUME"), event("RESUME"), event("BUDGET-STOP")]
    });
    const show = episode(input);
    expect(show.title).toBe("The One Where Someone Pulled the Plug");
    expect(show.scenes.map((s) => s.caption)).toEqual([
      "Ross counted the suspects",
      "The plug got pulled",
      "1 upgrade wouldn't behave",
      "Something went sideways",
      "Monica checked the gate",
      "Morning at the coffee shop"
    ]);
    expect(lines(input)).toEqual(expect.arrayContaining([
      "Someone pulled the plug 2 times. We came back and skipped what was already done.",
      "nanoid broke again?",
      "It's PARKED! WE WERE ON A BREAK!",
      'nanoid had a weird night: "draft-pr failed". It\'s a sign.',
      "1 pull request had issues. Rules control the fun!",
      "NO! 2 need your signature. We're going to bed."
    ]));
  });

  it("tells the CI, money, pivot and old-failure stories when they lead the night", () => {
    const ci = night({ states: [state("a", "needs_human", { reason: "CI failed" })] });
    expect(captions(ci)[1]).toBe("CI said no");
    expect(lines(ci)).toContain("1 pull request failed CI. Could CI BE any more red?");

    const broke = night({ events: [event("START"), event("BUDGET-STOP")] });
    expect(lines(broke)).toContain("$3.04 of $20.00 gone. Joey doesn't share budget... and there's none left!");

    const pivot = night({ states: [state("a", "ready", { fixAttempts: 2, ciIgnored: ["lint"], gate: { status: "OK", failed: [] } }), state("b", "parked", { fixAttempts: 1, reason: "tests fail" })] });
    const show = episode(pivot);
    expect(show.scenes.find((s) => s.set === "couch")?.actors.map((a) => a.says)).toEqual(["PIVOT! PIVOT! PIVOT!", "1 of 2 fixed. Shut up, shut up!"]);
    expect(lines(pivot)).toContain("1 pull request. Not one smudge!");
    expect(captions(night({ states: [state("a", "ready", { ciIgnored: ["lint"] })] }))).toContain("Old CI failures");
    expect(lines(night({ states: [state("a", "ready")] }))).toContain("1 upgrade ready to merge. Before coffee, even.");
    expect(lines(night({ states: [state("a", "ready")] })).at(-1)).toBe("NO! 1 ready for you. We're going to bed.");
  });

  it("picks a joke variant from the night's date, the same one every time", () => {
    const suspects = { queue: { items: [{ id: "a" } as never], parked: [] }, states: [state("a", "ready", { triage: "reachable: yes" })] };
    const one = lines(night({ ...suspects, events: [event("START", "2026-12-19T01:00:00+05:30")] }))[0];
    const two = lines(night({ ...suspects, events: [event("START", "2026-12-21T01:00:00+05:30")] }))[0];
    expect(new Set([one, two])).toEqual(new Set([
      "1 suspects. Only 1 are reachable. That's a BIG difference!",
      "1 suspects tonight. 1 can actually hurt you. I checked. Twice."
    ]));
    expect(lines(night({ ...suspects, events: [event("START", "2026-12-19T01:00:00+05:30")] }))[0]).toBe(one);
    expect(episode(night({ events: [] })).scenes).toHaveLength(6);
  });

  it("shortens long names and lists how many more there are", () => {
    const long = night({ states: [state("an-extremely-long-package-name", "parked"), state("b", "parked")] });
    expect(lines(long)).toContain("an-extremely-lo… +1 broke again?");
  });

  it("writes the episode as a script and draws every panel", () => {
    const input = night({
      states: [state("a", "ready", { fixAttempts: 1, gate: { status: "OK", failed: [] } }), state("b", "needs_human", { reason: "CI failed" })],
      queue: { items: [{ id: "a" } as never], parked: [] },
      events: [event("START"), event("RESUME")]
    });
    const show = episode(input);
    const script = episodeMarkdown(show);
    expect(script[0]).toBe("## The One Where Someone Pulled the Plug");
    expect(script[2]).toMatch(/^1\. \*\*ROSS COUNTED THE SUSPECTS\.\*\* Ross: "/);

    const html = episodeHtml(show);
    expect(html.match(/<figure class="fpanel">/g)).toHaveLength(6);
    expect(html).toContain('<filter id="wobble">');
    expect(html).toContain('aria-label="Ross says: ');
    expect(html).toContain('fill="#E58A4E"'); // the couch
    expect(html).toContain(">1</text>"); // the number on Ross's board
    // Every friend, pose and prop can be drawn, and text is escaped
    const all = episodeHtml({
      title: "The One With <Everything>",
      scenes: [
        { caption: "a", actors: [{ who: "phoebe", pose: "hold", mood: "laugh", prop: "guitar", says: "x" }, { who: "joey", pose: "slump", mood: "frown", prop: "plate" }] },
        { caption: "b", actors: [{ who: "monica", pose: "up", mood: "shout", prop: "spray" }, { who: "chandler", pose: "stand", mood: "smirk", prop: "laptop" }] },
        { caption: "c", actors: [{ who: "rachel", pose: "point", mood: "smile", prop: "mug" }, { who: "ross", pose: "shrug", mood: "smile", prop: "sandwich" }] },
        { caption: "d", actors: [{ who: "phoebe", pose: "shrug", mood: "smile", prop: "plug", says: "word ".repeat(40) }] },
        { caption: "e", actors: [{ who: "ross", pose: "point", mood: "smile", prop: "board" }], label: "7" },
        { caption: "f", actors: [{ who: "chandler", pose: "hold", mood: "smirk", prop: "papers" }] }
      ]
    });
    expect(all).toContain("The One With &lt;Everything&gt;");
    expect(all.match(/<tspan/g)?.length).toBe(1 + 4); // a long line stops at four lines
    expect(all).toContain('fill="#D9A066"'); // the guitar
  });

  it("draws the episode as one picture for email and chat, with its words as alt text", () => {
    const show = episode(night({ states: [state("a", "ready", { fixAttempts: 1 })], queue: { items: [{ id: "a" } as never], parked: [] } }));
    const svg = episodeSvg(show);
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="576" height="786"/);
    expect(svg).toContain("<defs><filter id=\"wobble\">");
    expect(svg).toContain(">THE ONE WITH THE PIVOT</text>");
    expect(svg.match(/<svg x=/g)).toHaveLength(6);
    expect(svg).toContain(">MORNING AT THE COFFEE SHOP</text>");
    expect(episodeAlt(show)).toMatch(/^The One With the Pivot\. 1\. Ross counted the suspects: Ross says: 1 suspects/);

    const png = episodePng(show);
    expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    // Drawn at twice the size: the width sits in the PNG header
    expect(png.readUInt32BE(16)).toBe(1152);
  });
});
