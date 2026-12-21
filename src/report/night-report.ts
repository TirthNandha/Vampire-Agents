import { readFileSync } from "node:fs";
import { join } from "node:path";
import { shiftNote, writeReport, type ReportInput } from "../agents/reporter.js";
import type { Budget } from "../budget.js";
import type { Queue } from "../queue.js";
import { readEvents, type LogEvent, type RunLog } from "../tools/log.js";
import type { ItemState } from "../workflows/item.js";

export type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ ok: boolean; status: number }>;

/** Sends the report to a Discord or Slack webhook. */
export async function postReport(url: string, markdown: string, request: Fetch = fetch): Promise<void> {
  const text = markdown.length > 1900 ? `${markdown.slice(0, 1900)}\n…` : markdown;
  const slack = new URL(url).hostname.endsWith("slack.com");
  const response = await request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(slack ? { text } : { content: text, allowed_mentions: { parse: [] } }),
    signal: AbortSignal.timeout(15_000)
  });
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

/** Emails the report through the Resend API: the HTML as the body, the Markdown as the plain-text part. */
export async function emailReport(
  settings: EmailSettings,
  subject: string,
  markdown: string,
  html: string,
  request: Fetch = fetch
): Promise<void> {
  const response = await request("https://api.resend.com/emails", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${settings.apiKey}` },
    body: JSON.stringify({
      from: settings.from,
      to: settings.to.split(",").map((address) => address.trim()).filter(Boolean),
      subject,
      html,
      text: markdown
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
  return { apiKey, to, from: env["REPORT_EMAIL_FROM"] || "Night Shift <onboarding@resend.dev>" };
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
    const markdown = writeReport(file, { ...input, note, spentUsd: budget.nightUsd() });
    if (webhookUrl) {
      try {
        await post(webhookUrl, markdown);
      } catch (error) {
        // The report is on disk; a failed post must not fail the night
        log.write({ kind: "STEP", step: "report", message: `webhook failed: ${(error as Error).message}` });
      }
    }
    if (email) {
      try {
        const html = readFileSync(file.replace(/\.md$/, ".html"), "utf8");
        await sendEmail(email, `Shift handover ${date}${repo ? ` (${repo})` : ""}`, markdown, html);
      } catch (error) {
        log.write({ kind: "STEP", step: "report", message: `email failed: ${(error as Error).message}` });
      }
    }
    return file;
  };
}
