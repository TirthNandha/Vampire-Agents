import { Resvg } from "@resvg/resvg-js";
import { fileURLToPath } from "node:url";
import type { ReportInput } from "../agents/reporter.js";
import type { ItemState } from "../workflows/item.js";

/**
 * The night as a six-panel sitcom strip with the six friends, drawn as doodled stick figures.
 * Panels are built from parts (a friend, a pose, a mood, a prop), so any night can be drawn.
 * Every number and name in it comes from tonight's facts.
 */

type Friend = "rachel" | "monica" | "phoebe" | "ross" | "chandler" | "joey";
type Pose = "stand" | "point" | "up" | "shrug" | "hold" | "slump";
type Mood = "smile" | "laugh" | "frown" | "smirk" | "shout";
type Prop = "board" | "guitar" | "sandwich" | "spray" | "mug" | "plug" | "papers" | "plate" | "laptop";

export interface Actor {
  who: Friend;
  pose: Pose;
  mood: Mood;
  says?: string;
  prop?: Prop;
}

export interface Scene {
  caption: string;
  actors: Actor[];
  /** A set piece drawn between the actors. */
  set?: "couch";
  /** Text written on the prop, such as the number on Ross's board. */
  label?: string;
}

export interface Episode {
  title: string;
  scenes: Scene[];
}

const NAMES: Record<Friend, string> = {
  rachel: "Rachel",
  monica: "Monica",
  phoebe: "Phoebe",
  ross: "Ross",
  chandler: "Chandler",
  joey: "Joey"
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const short = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const of = (states: readonly ItemState[], status: ItemState["status"]) => states.filter((s) => s.status === status);
const money = (n: number) => `$${n.toFixed(2)}`;

/** The same night always tells the same jokes; another night picks other ones. */
const pick = <T>(options: readonly T[], seed: number): T => options[seed % options.length] as T;

interface Candidate {
  title: string;
  scene: Scene;
}

/** Builds tonight's episode: an opening, the night's four biggest moments (trouble first), and the morning. */
export function episode(input: ReportInput): Episode {
  const { states, queue, events } = input;
  const seed = [...(events[0]?.at.slice(0, 10) ?? "")].reduce((sum, c) => sum + c.charCodeAt(0), 0);
  const suspects = queue.items.length + queue.parked.length;
  const reachable = states.filter((s) => s.triage?.startsWith("reachable")).length;
  const broke = states.filter((s) => s.fixAttempts).length;
  const fixed = states.filter((s) => s.fixAttempts && s.status !== "parked").length;
  const parked = of(states, "parked");
  const toolFailure = parked.find((s) => /\bfailed:/.test(s.reason ?? ""));
  const gated = states.filter((s) => s.gate);
  const stopped = gated.filter((s) => s.gate?.status === "ERROR").length;
  const ciFailed = of(states, "needs_human").filter((s) => s.reason?.includes("CI failed")).length;
  const ciIgnored = states.filter((s) => s.ciIgnored?.length).length;
  const resumes = events.filter((e) => e.kind === "RESUME").length;
  const broke$ = events.some((e) => e.kind === "BUDGET-STOP");
  const ready = of(states, "ready").length;
  const needs = of(states, "needs_human").length + queue.parked.filter((p) => p.shipped && p.severity !== undefined).length;
  const spent = `${money(input.spentUsd)} of ${money(input.capUsd)}`;
  const firstName = (list: readonly ItemState[]) =>
    `${short(list[0]?.name ?? "", 16)}${list.length > 1 ? ` +${list.length - 1}` : ""}`;

  const opening: Scene =
    suspects > 0
      ? {
          caption: "Ross counted the suspects",
          label: String(suspects),
          actors: [{
            who: "ross",
            pose: "point",
            mood: "smile",
            prop: "board",
            says: pick([
              `${suspects} suspects. Only ${reachable} are reachable. That's a BIG difference!`,
              `${suspects} suspects tonight. ${reachable} can actually hurt you. I checked. Twice.`
            ], seed)
          }]
        }
      : {
          caption: "A quiet night",
          label: "0",
          actors: [{ who: "ross", pose: "shrug", mood: "frown", prop: "board", says: "No suspects tonight. I'm almost disappointed." }]
        };

  // Trouble comes first, so it always makes the strip
  const moments: (Candidate | false)[] = [
    resumes > 0 && {
      title: "The One Where Someone Pulled the Plug",
      scene: {
        caption: "The plug got pulled",
        actors: [{ who: "phoebe", pose: "shrug", mood: "smile", prop: "plug", says: `Someone pulled the plug ${plural(resumes, "time")}. We came back and skipped what was already done.` }]
      }
    },
    parked.length > 0 && {
      title: "The One With the Break",
      scene: {
        caption: `${plural(parked.length, "upgrade")} wouldn't behave`,
        actors: [
          { who: "rachel", pose: "stand", mood: "frown", says: `${firstName(parked)} broke again?` },
          { who: "ross", pose: "up", mood: "shout", says: "It's PARKED! WE WERE ON A BREAK!" }
        ]
      }
    },
    toolFailure !== undefined && {
      title: "The One Where Something Went Sideways",
      scene: {
        caption: "Something went sideways",
        actors: [{
          who: "phoebe",
          pose: "shrug",
          mood: "smirk",
          says: `${short(toolFailure.name, 16)} had a weird night: "${short((toolFailure.reason ?? "").split(":")[0] ?? "", 24)}". It's a sign.`
        }]
      }
    },
    stopped > 0 && {
      title: "The One Where Monica Said No",
      scene: {
        caption: "Monica checked the gate",
        actors: [
          { who: "chandler", pose: "stand", mood: "smirk", says: "So... how bad?" },
          { who: "monica", pose: "hold", mood: "shout", prop: "spray", says: `${plural(stopped, "pull request")} had issues. Rules control the fun!` }
        ]
      }
    },
    ciFailed > 0 && {
      title: "The One Where CI Said No",
      scene: {
        caption: "CI said no",
        actors: [{ who: "chandler", pose: "hold", mood: "frown", prop: "laptop", says: `${plural(ciFailed, "pull request")} failed CI. Could CI BE any more red?` }]
      }
    },
    broke$ && {
      title: "The One Where the Money Ran Out",
      scene: {
        caption: "The money ran out",
        actors: [{ who: "joey", pose: "hold", mood: "frown", prop: "plate", says: `${spent} gone. Joey doesn't share budget... and there's none left!` }]
      }
    },
    broke > 0 && {
      title: "The One With the Pivot",
      scene: {
        caption: `${plural(broke, "upgrade")} broke the tests`,
        set: "couch",
        actors: [
          { who: "ross", pose: "hold", mood: "shout", says: "PIVOT! PIVOT! PIVOT!" },
          { who: "chandler", pose: "hold", mood: "smirk", says: `${fixed} of ${broke} fixed. Shut up, shut up!` }
        ]
      }
    },
    gated.length > 0 && stopped === 0 && {
      title: "The One Where Monica Found Nothing",
      scene: {
        caption: "Monica checked the gate",
        actors: [
          { who: "joey", pose: "stand", mood: "smile", says: "Did they get past Monica?" },
          { who: "monica", pose: "hold", mood: "smile", prop: "spray", says: `${plural(gated.length, "pull request")}. Not one smudge!` }
        ]
      }
    },
    ciIgnored > 0 && {
      title: "The One With the Old CI Failures",
      scene: {
        caption: "Old CI failures",
        actors: [{ who: "chandler", pose: "hold", mood: "smirk", prop: "laptop", says: "Could CI BE any more broken? It was like that before we got here." }]
      }
    },
    !broke$ && {
      title: "The One Where Joey Didn't Share",
      scene: {
        caption: "Joey held the wallet",
        actors: [{
          who: "joey",
          pose: "hold",
          mood: "laugh",
          prop: "sandwich",
          says: pick([`${spent} spent. Joey doesn't share budget!`, `${spent} spent. The rest? Joey's saving it for sandwiches.`], seed)
        }]
      }
    },
    // Fillers for a quiet night, still from the facts
    ready > 0 && {
      title: "The One With the Good News",
      scene: {
        caption: "Rachel found the good news",
        actors: [{ who: "rachel", pose: "hold", mood: "smile", prop: "mug", says: `${plural(ready, "upgrade")} ready to merge. Before coffee, even.` }]
      }
    },
    {
      title: "The One With the Song",
      scene: {
        caption: "Phoebe's night set",
        actors: [{ who: "phoebe", pose: "hold", mood: "laugh", prop: "guitar", says: `I wrote a song about your ${plural(queue.items.length, "package")}. It's called "Smelly Dependency".` }]
      }
    },
    {
      title: "The One With the Quiet Night",
      scene: {
        caption: "A quiet stretch",
        actors: [{ who: "chandler", pose: "slump", mood: "smirk", says: `${states.length} handled. Could this night BE any more quiet?` }]
      }
    },
    {
      title: "The One Where Monica Checked Twice",
      scene: {
        caption: "Monica checked the list",
        actors: [{ who: "monica", pose: "hold", mood: "smile", prop: "papers", says: `${plural(queue.items.length, "package")} on the list. I checked it twice. It's not a problem!` }]
      }
    }
  ];
  const middle = moments.filter((m): m is Candidate => m !== false).slice(0, 4);

  const morning: Scene = {
    caption: "Morning at the coffee shop",
    actors: [
      { who: "rachel", pose: "hold", mood: "smile", prop: "mug", says: "Wait. Did anyone merge anything?" },
      {
        who: "chandler",
        pose: "hold",
        mood: "smirk",
        prop: "papers",
        says: needs > 0
          ? `NO! ${needs} need your signature. We're going to bed.`
          : ready > 0
            ? `NO! ${ready} ready for you. We're going to bed.`
            : "NO! Nothing to sign. We're going to bed."
      }
    ]
  };
  return { title: middle[0]?.title ?? "The One With the Quiet Night", scenes: [opening, ...middle.map((m) => m.scene), morning] };
}

/** The episode as a short script, for Markdown, Discord and the plain-text email. */
export function episodeMarkdown(show: Episode): string[] {
  return [
    `## ${show.title}`,
    "",
    ...show.scenes.map(
      (scene, i) => `${i + 1}. **${scene.caption.toUpperCase()}.** ${scene.actors.filter((a) => a.says).map((a) => `${NAMES[a.who]}: "${a.says}"`).join(" ")}`
    ),
    ""
  ];
}

// ---- Drawing ---------------------------------------------------------------------------------

const INK = "#1F2937";
const HY = 74; // head centre
const esc = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

/** Hair drawn behind the head, then on top of it, relative to the head centre (radius 15). */
const HAIR: Record<Friend, { back?: string; top: string; color: string }> = {
  rachel: {
    color: "#B98552",
    back: "M-16,-4 Q-18,-21 0,-20 Q18,-21 16,-4 Q19,10 25,24 Q17,20 14,27 Q12,16 12,6 L-12,6 Q-12,16 -14,27 Q-17,20 -25,24 Q-19,10 -16,-4Z",
    top: "M-15,-3 Q-13,-19 2,-19 Q16,-18 15,-2 Q5,-13 -15,-3Z"
  },
  monica: {
    color: "#2E2420",
    back: "M-17,-4 Q-18,-21 0,-20 Q18,-21 17,-4 L18,13 L10,13 L12,0 L-12,0 L-10,13 L-18,13Z",
    top: "M-15,-4 Q-14,-19 0,-19 Q14,-19 15,-4 Q8,-9 0,-7 Q-8,-9 -15,-4Z"
  },
  phoebe: {
    color: "#E8C766",
    back: "M-16,-4 Q-18,-21 0,-20 Q18,-21 16,-4 Q22,8 18,18 Q24,28 18,42 L12,42 Q14,26 12,8 L-12,8 Q-14,26 -12,42 L-18,42 Q-24,28 -18,18 Q-22,8 -16,-4Z",
    top: "M-15,-3 Q-12,-19 0,-19 Q12,-19 15,-3 Q4,-11 -15,-3Z"
  },
  ross: { color: "#4A3426", top: "M-15,-2 Q-16,-19 0,-18 Q16,-19 15,-3 Q8,-11 0,-10 Q-8,-11 -15,-2Z" },
  chandler: { color: "#7A5536", top: "M-15,-1 Q-16,-19 0,-18 Q16,-19 15,-2 Q10,-9 -3,-11 Q-9,-8 -15,-1Z" },
  joey: { color: "#231A15", top: "M-15,-3 L-14,-12 L-9,-10 L-7,-19 L-2,-13 L2,-21 L5,-13 L10,-18 L11,-10 L15,-12 L15,-3 Q0,-10 -15,-3Z" }
};

function face(mood: Mood, f: number): string {
  const e = 2 * f;
  const brows = mood === "frown" || mood === "shout" ? `<path d="M${-8 + e},-8 L${-2 + e},-5 M${8 + e},-8 L${2 + e},-5"/>` : "";
  const mouth = {
    smile: `<path d="M${-6 + e},6 Q${e},12 ${6 + e},6" fill="none"/>`,
    laugh: `<path d="M${-7 + e},5 Q${e},15 ${7 + e},5 Z" fill="#fff"/>`,
    frown: `<path d="M${-5 + e},10 Q${e},5 ${5 + e},10" fill="none"/>`,
    smirk: `<path d="M${-3 + e},8 Q${3 + e},10 ${7 + e},4" fill="none"/>`,
    shout: `<ellipse cx="${e}" cy="8" rx="4" ry="5" fill="#fff"/>`
  }[mood];
  return `<circle cx="${-5 + e}" cy="-1" r="1.6" fill="${INK}" stroke="none"/><circle cx="${5 + e}" cy="-1" r="1.6" fill="${INK}" stroke="none"/>${brows}<path d="M${2 * f + f},1 q${3 * f},3 0,5" fill="none"/>${mouth}`;
}

/** Where the arms go, and where the front hand ends up. */
function arms(pose: Pose, x: number, f: number): { path: string; hand: [number, number] } {
  const s = `M${x},100`;
  switch (pose) {
    case "point":
      return { path: `${s} L${x + 34 * f},88 ${s} L${x - 12 * f},132`, hand: [x + 34 * f, 88] };
    case "up":
      return { path: `${s} L${x - 20},64 ${s} L${x + 20},64`, hand: [x + 20 * f, 64] };
    case "shrug":
      return { path: `${s} L${x - 18},112 L${x - 28},98 ${s} L${x + 18},112 L${x + 28},98`, hand: [x + 28 * f, 98] };
    case "hold":
      return { path: `${s} L${x + 24 * f},116 ${s} L${x + 8 * f},120 L${x + 20 * f},118`, hand: [x + 24 * f, 116] };
    case "slump":
      return { path: `${s} L${x - 6},136 ${s} L${x + 6},136`, hand: [x + 6 * f, 136] };
    default:
      return { path: `${s} L${x - 12},134 ${s} L${x + 12},134`, hand: [x + 12 * f, 134] };
  }
}

/** A prop held in the hand, centred on (0, 0). */
const HELD: Partial<Record<Prop, string>> = {
  sandwich:
    `<path d="M-14,-4 L14,-4 L10,-11 L-10,-11Z" fill="#F2C879"/><path d="M-15,-3 q3,3 6,0 q3,3 6,0 q3,3 6,0 q3,3 6,0 q3,3 6,0" stroke="#16A34A" fill="none"/><rect x="-14" y="0" width="28" height="5" rx="2" fill="#F2C879"/>`,
  spray: `<rect x="-5" y="-6" width="10" height="17" rx="2" fill="#9BD3EC"/><path d="M-3,-6 v-6 h9 l3,2" fill="none"/><path d="M14,-14 h1 M17,-10 h1 M16,-18 h1" stroke="#49B6E5"/>`,
  mug: `<path d="M-7,-9 h14 v12 q0,4 -4,4 h-6 q-4,0 -4,-4z" fill="#fff"/><path d="M7,-5 q5,0 5,4 q0,4 -5,3" fill="none"/><path d="M-2,-13 q2,-3 0,-6 M3,-13 q2,-3 0,-6" fill="none" stroke-width="1.5"/>`,
  papers: `<rect x="-10" y="-14" width="20" height="24" rx="1" fill="#fff" transform="rotate(-8)"/><rect x="-10" y="-14" width="20" height="24" rx="1" fill="#fff"/><path d="M-6,-8 h12 M-6,-3 h12 M-6,2 h8" stroke-width="1.5" fill="none"/>`,
  plate: `<ellipse cx="0" cy="0" rx="15" ry="4" fill="#fff"/><path d="M-4,-2 h1 M3,-1 h1" stroke-width="2"/>`,
  laptop: `<rect x="-14" y="-20" width="28" height="18" rx="2" fill="#fff"/><path d="M-18,-2 h36 l-3,4 h-30z" fill="#E5E7EB"/><path d="M-5,-15 l10,8 M5,-15 l-10,8" stroke="#DC2626"/>`,
  guitar:
    `<path d="M6,-12 L40,-34" stroke-width="3"/><ellipse cx="0" cy="0" rx="13" ry="10" fill="#D9A066" transform="rotate(-30)"/><ellipse cx="-8" cy="6" rx="10" ry="8" fill="#D9A066" transform="rotate(-30)"/><circle cx="-3" cy="2" r="3" fill="${INK}" stroke="none"/>`
};

function figure(actor: Actor, x: number, f: number): string {
  const hair = HAIR[actor.who];
  const { path, hand } = arms(actor.pose, x, f);
  const vest = actor.who === "chandler"
    ? `<path d="M${x - 9},94 L${x + 9},94 L${x + 7},128 L${x - 7},128Z" fill="#6B7FA3" fill-opacity=".8"/><path d="M${x - 5},94 L${x},104 L${x + 5},94" fill="#fff"/>`
    : "";
  const held = actor.prop && HELD[actor.prop] ? `<g transform="translate(${hand[0]} ${hand[1]})${f < 0 ? " scale(-1 1)" : ""}">${HELD[actor.prop]}</g>` : "";
  return [
    `<g filter="url(#wobble)">`,
    `<path d="M${x},89 L${x},136 M${x},136 L${x - 10},176 l-7,0 M${x},136 L${x + 10},176 l7,0" fill="none"/>`,
    vest,
    `<path d="${path}" fill="none"/>`,
    `<g transform="translate(${x} ${HY})">`,
    hair.back ? `<path d="${hair.back}" fill="${hair.color}" fill-opacity=".85"/>` : "",
    `<circle r="15" fill="#fff"/>`,
    `<path d="${hair.top}" fill="${hair.color}" fill-opacity=".9"/>`,
    face(actor.mood, f),
    `</g>`,
    held,
    `</g>`
  ].join("");
}

function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    if (line && `${line} ${word}`.length > width) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  return line ? [...lines, line] : lines;
}

/** A speech line above a head, with the little curved tail of the strip's style. */
function speech(text: string, headX: number, side: "left" | "right", width: number): string {
  const lines = wrap(text, width).slice(0, 4);
  const top = 40 - 14 * (lines.length - 1);
  const x = side === "left" ? 8 : 252;
  const anchor = side === "left" ? "start" : "end";
  const tspans = lines.map((line, i) => `<tspan x="${x}" y="${top + 14 * i}">${esc(line)}</tspan>`).join("");
  const d = side === "left" ? 1 : -1;
  return (
    `<text class="say" text-anchor="${anchor}" fill="${INK}" stroke="none" font-family="Patrick Hand, sans-serif" font-size="13">${tspans}</text>` +
    `<path d="M${headX + 18 * d},44 q${5 * d},6 ${-2 * d},12" fill="none" stroke-width="1.5"/>`
  );
}

function scenery(scene: Scene): string {
  const props = scene.actors.map((a) => a.prop);
  const parts: string[] = [];
  if (props.includes("board")) {
    parts.push(
      `<g filter="url(#wobble)"><rect x="152" y="58" width="86" height="60" rx="2" fill="#fff"/><path d="M164,118 L158,170 M226,118 L232,170" fill="none"/>` +
        `<path d="M160,70 h28 M160,77 h20" stroke-width="1.5" fill="none"/></g>` +
        `<text x="196" y="106" text-anchor="middle" class="board" fill="#DC2626" stroke="none" font-family="Patrick Hand, sans-serif" font-size="28">${esc(scene.label ?? "")}</text>`
    );
  }
  if (props.includes("plug")) {
    parts.push(
      `<g filter="url(#wobble)"><path d="M256,140 Q226,180 196,168" fill="none"/><rect x="178" y="160" width="18" height="14" rx="2" fill="#fff"/>` +
        `<path d="M178,164 h-8 M178,170 h-8" fill="none"/><path d="M160,140 l-8,10 h7 l-8,12" fill="none" stroke="#D97706"/></g>`
    );
  }
  if (scene.set === "couch") {
    parts.push(
      `<g filter="url(#wobble)" transform="translate(130 112) rotate(-18)"><rect x="-44" y="-24" width="88" height="16" rx="4" fill="#E58A4E" fill-opacity=".85"/>` +
        `<rect x="-44" y="-10" width="88" height="22" rx="4" fill="#E58A4E" fill-opacity=".85"/><rect x="-52" y="-18" width="10" height="30" rx="3" fill="#E58A4E"/>` +
        `<rect x="42" y="-18" width="10" height="30" rx="3" fill="#E58A4E"/></g>`
    );
  }
  return parts.join("");
}

/** A panel's drawing: its figures, props and speech, in a 260 x 190 box. */
function panelArt(scene: Scene, ground: string): string {
  const two = scene.actors.length > 1;
  const hasSidePiece = scene.actors.some((a) => a.prop === "board" || a.prop === "plug");
  const placed: [Actor, number, number][] = two
    ? scene.set === "couch"
      ? [[scene.actors[0] as Actor, 62, 1], [scene.actors[1] as Actor, 198, -1]]
      : [[scene.actors[0] as Actor, 72, 1], [scene.actors[1] as Actor, 188, -1]]
    : [[scene.actors[0] as Actor, hasSidePiece ? 92 : 120, 1]];
  const said = placed
    .filter(([a]) => a.says)
    .map(([a, x, f]) => speech(a.says as string, x, f > 0 ? "left" : "right", two ? 20 : 34))
    .join("");
  return (
    `<path d="M14,180 H246" stroke="${ground}" stroke-width="7" opacity=".5" filter="url(#wash)"/>` +
    `<path d="M14,181 h40 M150,181 h60" stroke-width="1.5"/>` +
    scenery(scene) +
    placed.map(([a, x, f]) => figure(a, x, f)).join("") +
    said
  );
}

const STROKE = `fill="none" stroke="${INK}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"`;
const FILTERS =
  `<filter id="wobble"><feTurbulence type="fractalNoise" baseFrequency="0.04" numOctaves="2" seed="7"/><feDisplacementMap in="SourceGraphic" scale="2.4"/></filter>` +
  `<filter id="wash"><feTurbulence type="fractalNoise" baseFrequency="0.09" numOctaves="3" seed="2"/><feDisplacementMap in="SourceGraphic" scale="6"/></filter>`;

/** What a screen reader hears for a panel, and the image's alt text. */
const spoken = (scene: Scene) => scene.actors.map((a) => `${NAMES[a.who]}${a.says ? ` says: ${a.says}` : ""}`).join(". ");

function panel(scene: Scene, ground: string): string {
  return (
    `<figure class="fpanel"><figcaption>${esc(scene.caption)}</figcaption>` +
    `<svg viewBox="0 0 260 190" role="img" aria-label="${esc(spoken(scene))}" ${STROKE}>${panelArt(scene, ground)}</svg></figure>`
  );
}

export const FRIENDS_FONT =
  '<link href="https://fonts.googleapis.com/css2?family=Patrick+Hand&family=Patrick+Hand+SC&display=swap" rel="stylesheet">';

export const FRIENDS_CSS = `
.episode{margin:0 0 var(--space-16)}
.episode h2.ep-title{margin:var(--space-24) 0 var(--space-12);text-align:center;text-decoration:none;font:400 var(--text-24) 'Patrick Hand SC',var(--font-display);letter-spacing:.06em;color:var(--color-ink)}
.fstrip{display:grid;grid-template-columns:repeat(2,1fr);gap:var(--space-16)}
@media (max-width:560px){.fstrip{grid-template-columns:1fr}}
.fpanel{margin:0;border:2px solid var(--color-ink);background:#fff;padding:var(--space-8) var(--space-8) 0}
.fpanel figcaption{font:var(--text-18)/1.2 'Patrick Hand SC',var(--font-display);letter-spacing:.03em;text-transform:uppercase;color:var(--color-ink);padding:var(--space-4) var(--space-8) 0;min-height:2.4em}
.fpanel svg{display:block;width:100%;height:auto}
.fpanel .say{font:13px 'Patrick Hand',var(--font-primary)}
.fpanel .board{font:700 28px 'Patrick Hand',var(--font-primary)}
`;

const GROUNDS = ["#9BC48A", "#F3D57A", "#F3D57A", "#9BD3EC", "#F3D57A", "#F2B8A0"];

export function episodeHtml(show: Episode): string {
  return (
    `<section class="episode"><h2 class="ep-title">${esc(show.title)}</h2>` +
    `<svg width="0" height="0" style="position:absolute" aria-hidden="true">${FILTERS}</svg>` +
    `<div class="fstrip">${show.scenes.map((scene, i) => panel(scene, GROUNDS[i % GROUNDS.length] as string)).join("")}</div></section>`
  );
}

// ---- The strip as one picture, for email and chat, where pages cannot draw SVG ------------------

const PANEL_W = 260;
const PANEL_H = 226; // a caption band of 36 over the 190 drawing
const GAP = 16;
const MARGIN = 20;
const TOP = 56;

/** The whole episode as one standalone SVG: the title, then the six panels, two to a row. */
export function episodeSvg(show: Episode): string {
  const width = MARGIN * 2 + PANEL_W * 2 + GAP;
  const rows = Math.ceil(show.scenes.length / 2);
  const height = TOP + rows * PANEL_H + (rows - 1) * GAP + MARGIN;
  const panels = show.scenes.map((scene, i) => {
    const x = MARGIN + (i % 2) * (PANEL_W + GAP);
    const y = TOP + Math.floor(i / 2) * (PANEL_H + GAP);
    return (
      `<rect x="${x}" y="${y}" width="${PANEL_W}" height="${PANEL_H}" fill="#fff" stroke="${INK}" stroke-width="2"/>` +
      `<text x="${x + 12}" y="${y + 24}" fill="${INK}" font-family="Patrick Hand, sans-serif" font-size="16" letter-spacing=".6">${esc(scene.caption.toUpperCase())}</text>` +
      `<svg x="${x}" y="${y + 36}" width="${PANEL_W}" height="190" viewBox="0 0 260 190" ${STROKE}>${panelArt(scene, GROUNDS[i % GROUNDS.length] as string)}</svg>`
    );
  });
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><defs>${FILTERS}</defs>` +
    `<rect width="${width}" height="${height}" fill="#fff"/>` +
    `<text x="${width / 2}" y="38" text-anchor="middle" fill="${INK}" font-family="Patrick Hand, sans-serif" font-size="26" letter-spacing="1.5">${esc(show.title.toUpperCase())}</text>` +
    `${panels.join("")}</svg>`
  );
}

/** The panels as words, for the picture's alt text. */
export const episodeAlt = (show: Episode): string =>
  `${show.title}. ${show.scenes.map((scene, i) => `${i + 1}. ${scene.caption}: ${spoken(scene)}`).join(" ")}`;

const FONT_FILE = fileURLToPath(new URL("../../assets/fonts/PatrickHand-Regular.ttf", import.meta.url));

/** The episode as a PNG, drawn at twice its size so it stays sharp on phones. */
export function episodePng(show: Episode): Buffer {
  const resvg = new Resvg(episodeSvg(show), {
    fitTo: { mode: "zoom", value: 2 },
    font: { fontFiles: [FONT_FILE], loadSystemFonts: false, defaultFontFamily: "Patrick Hand" }
  });
  return resvg.render().asPng();
}
