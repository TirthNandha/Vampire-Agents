import { join } from "node:path";
import { EPISODE_CID, shiftNote, writeReport, type ReportInput, type WrittenReport } from "../agents/reporter.js";
import type { Budget } from "../budget.js";
import type { Queue } from "../queue.js";
import { readEvents, type LogEvent, type RunLog } from "../tools/log.js";
import type { ItemState } from "../workflows/item.js";

export type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string | FormData; signal: AbortSignal }) => Promise<{ ok: boolean; status: number }>;

/** Cuts a message at a line break, so a link is never cut in half. */
function fit(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.lastIndexOf("\n", max);
  return `${text.slice(0, cut > 0 ? cut : max)}\n…`;
}

/**
 * Sends the report to a Discord or Slack webhook. Discord also gets the comic as an attached
 * picture, and no link previews; a Slack incoming webhook takes text only.
 */
export async function postReport(url: string, message: string, request: Fetch = fetch, image?: WrittenReport["image"]): Promise<void> {
  const text = fit(message, 1900);
  const slack = new URL(url).hostname.endsWith("slack.com");
  // 4 is Discord's flag for "no link previews", which would bury the card under PR cards
  const discord = { content: text, flags: 4, allowed_mentions: { parse: [] } };
  let body: string | FormData = JSON.stringify(slack ? { text } : discord);
  let headers: Record<string, string> = { "Content-Type": "application/json" };
  if (!slack && image) {
    const form = new FormData();
    form.append("payload_json", JSON.stringify({ ...discord, attachments: [{ id: 0, filename: "episode.png", description: image.alt.slice(0, 1024) }] }));
    form.append("files[0]", new Blob([new Uint8Array(image.png)], { type: "image/png" }), "episode.png");
    body = form;
    headers = {};
  }
  const response = await request(url, { method: "POST", headers, body, signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`the webhook answered ${response.status}`);
}

/** The events since the last new night began, so two nights of one date stay apart. */
export function tonight(events: readonly LogEvent[]): LogEvent[] {
  const start = events.findLastIndex((event) => event.kind === "START" && event.message === "new night");
  return events.slice(Math.max(0, start));
}

export interface EmailSettings {
  apiKey: string;
  to: string;
  from: string;
}

/**
 * Emails the report through the Resend API: the HTML as the body, the Markdown as the plain-text
 * part, and the comic as an inline picture the HTML shows by its content id.
 */
export async function emailReport(
  settings: EmailSettings,
  subject: string,
  markdown: string,
  html: string,
  request: Fetch = fetch,
  image?: WrittenReport["image"]
): Promise<void> {
  const response = await request("https://api.resend.com/emails", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${settings.apiKey}` },
    body: JSON.stringify({
      from: settings.from,
      to: settings.to.split(",").map((address) => address.trim()).filter(Boolean),
      subject,
      html,
      text: markdown,
      ...(image ? { attachments: [{ filename: "episode.png", content: image.png.toString("base64"), content_type: "image/png", content_id: EPISODE_CID }] } : {})
    }),
    signal: AbortSignal.timeout(15_000)
  });
  if (!response.ok) throw new Error(`Resend answered ${response.status}`);
}

/** The email settings from the environment, or undefined when any is missing. */
export function emailSettings(env: Record<string, string | undefined>): EmailSettings | undefined {
  const apiKey = env["RESEND_API_KEY"];
  const to = env["REPORT_EMAIL_TO"];
  if (!apiKey || !to) return undefined;
  return { apiKey, to, from: env["REPORT_EMAIL_FROM"] || "Vampire Agents <onboarding@resend.dev>" };
}

export interface NightReportOptions {
  runsDir: string;
  date: string;
  budget: Budget;
  log: RunLog;
  repo?: string | undefined;
  agent?: Parameters<Budget["spendOnAgent"]>[1];
  webhookUrl?: string | undefined;
  post?: typeof postReport;
  email?: EmailSettings | undefined;
  sendEmail?: typeof emailReport;
}

/** The night's last step: write the report, then post it if there is somewhere to post it. */
export function createNightReport(options: NightReportOptions) {
  const { runsDir, date, budget, log, repo, agent, webhookUrl, post = postReport, email, sendEmail = emailReport } = options;
  return async (states: readonly ItemState[], queue: Queue): Promise<string> => {
    const input: ReportInput = {
      ...(repo ? { repo } : {}),
      states,
      queue,
      events: tonight(readEvents(log.jsonlFile)),
      spentUsd: budget.nightUsd(),
      capUsd: budget.capUsd,
      tirionRuns: budget.tirionRuns()
    };
    const note = agent ? await shiftNote(input, agent, budget) : undefined;
    const file = join(runsDir, date, "morning-report.md");
    const written = writeReport(file, { ...input, note, spentUsd: budget.nightUsd() });
    if (webhookUrl) {
      try {
        await post(webhookUrl, written.chat, undefined, written.image);
      } catch (error) {
        // The report is on disk; a failed post must not fail the night
        log.write({ kind: "STEP", step: "report", message: `webhook failed: ${(error as Error).message}` });
      }
    }
    if (email) {
      try {
        await sendEmail(email, `Shift handover ${date}${repo ? ` (${repo})` : ""}`, written.markdown, written.email, undefined, written.image);
      } catch (error) {
        log.write({ kind: "STEP", step: "report", message: `email failed: ${(error as Error).message}` });
      }
    }
    return file;
  };
}
