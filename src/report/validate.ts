const CLAIM = /\bpassed\b|\bgate OK\b/i;
const LINK = /\]\(https?:\/\/|\]\(demo:\/\//;

/** Lines that say something passed without a link to the evidence. */
export function unbackedClaims(markdown: string): string[] {
  return markdown.split("\n").filter((line) => CLAIM.test(line) && !LINK.test(line));
}

/**
 * The Reporter agent's note is free text from a model, so it may only be colour: no links, no
 * verdicts, and no number that is not in the facts it was given. Returns undefined to drop it.
 */
export function acceptNote(note: string, facts: string): string | undefined {
  const text = note.replaceAll(/\s+/g, " ").trim();
  if (text === "" || text.length > 600) return undefined;
  if (/https?:|\[|<|\bpass(?:ed|es|ing)?\b|\bgreen\b|\bmerged\b|\bsafe\b/i.test(text)) return undefined;
  const known = new Set(facts.match(/\d+/g) ?? []);
  return (text.match(/\d+/g) ?? []).every((number) => known.has(number)) ? text : undefined;
}
