const CLAIM = /\bpassed\b|\bgate OK\b/i;
const LINK = /\]\(https?:\/\/|\]\(demo:\/\//;

/** Lines that say something passed without a link to the evidence. */
export function unbackedClaims(markdown: string): string[] {
  return markdown.split("\n").filter((line) => CLAIM.test(line) && !LINK.test(line));
}

/**
 * Why a free-text Reporter note must be rejected, or undefined when it is safe to publish.
 * The note may only be colour: no links, no verdicts, and no number that is not in the facts.
 */
export function noteRejection(note: string, facts: string): string | undefined {
  const text = note.replaceAll(/\s+/g, " ").trim();
  if (text === "" || text.length > 600) return "must be 1 to 600 characters";
  if (/https?:|\[|<|\bpass(?:ed|es|ing)?\b|\bgreen\b|\bmerged\b|\bsafe\b/i.test(text)) {
    return "must not contain links, brackets, or the words passed, green, merged or safe";
  }
  const known = new Set(facts.match(/\d+/g) ?? []);
  const unknown = (text.match(/\d+/g) ?? []).filter((number) => !known.has(number));
  return unknown.length === 0 ? undefined : `uses numbers not in the facts: ${[...new Set(unknown)].join(", ")}`;
}

/**
 * The Reporter agent's note is free text from a model, so it may only be colour: no links, no
 * verdicts, and no number that is not in the facts it was given. Returns undefined to drop it.
 */
export function acceptNote(note: string, facts: string): string | undefined {
  const text = note.replaceAll(/\s+/g, " ").trim();
  return noteRejection(text, facts) === undefined ? text : undefined;
}
