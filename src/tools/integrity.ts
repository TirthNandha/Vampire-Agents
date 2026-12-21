/**
 * Looks for a change that makes tests pass by weakening them. It reads a
 * `git diff --no-renames` against the base branch and returns what is wrong, if anything.
 * It cannot see a loosened assertion, so a person still reviews every pull request.
 */

const TEST_FILE = /((^|\/)(tests?|__tests__)\/)|(\.(test|spec)\.[cm]?[jt]sx?$)/;
/** Files that decide what CI, linters, coverage and mocha run. An upgrade has no reason to change them. */
const PROTECTED =
  /^\.github\/|^sonar-project\.properties$|^test\/mocha\.opts$|^\.mocharc|^(?:jest|vitest|eslint)\.config|^\.eslintrc|^\.(?:nycrc|c8rc)/;
const TITLE = /\b(?:it|describe|context|test|specify)(?:\.\w+)?\s*\(\s*(["'`])(.*?)\1/;
const DISABLES = /\b(?:it|describe|context|test|specify)\.(?:skip|only|todo)\b|\bx(?:it|describe|context|test|specify)\s*\(|\bthis\.skip\s*\(/;
const COMMENTED = /^\s*(?:\/\/|\*|\/\*)/;

function removedTitles(removed: readonly string[], added: readonly string[]): string[] {
  const titles = (lines: readonly string[]) =>
    lines.filter((line) => !COMMENTED.test(line)).flatMap((line) => TITLE.exec(line)?.[2] ?? []);
  const kept = titles(added);
  return titles(removed).filter((title) => {
    const at = kept.indexOf(title);
    if (at === -1) return true;
    kept.splice(at, 1);
    return false;
  });
}

/**
 * The lines existing test files lost or had rewritten, with what replaced them. Adding tests does
 * not count. A change that does this may be right, but only a person can say so.
 */
export function changedTestLines(diff: string): string[] {
  return diff
    .split(/^diff --git /m)
    .slice(1)
    .flatMap((section) => {
      const lines = section.split("\n");
      const header = lines[0] as string;
      const path = header.slice(header.lastIndexOf(" b/") + 3);
      const start = lines.findIndex((line) => line.startsWith("@@"));
      if (!TEST_FILE.test(path) || start === -1) return [];
      const found: string[] = [];
      let block: string[] = [];
      const flush = () => {
        if (block.some((line) => line.startsWith("-") && line.slice(1).trim() !== "")) found.push(...block);
        block = [];
      };
      for (const line of lines.slice(start)) {
        if (line.startsWith("+") || line.startsWith("-")) block.push(line);
        else flush();
      }
      flush();
      return found.length > 0 ? [`# ${path}`, ...found] : [];
    });
}

/** The most lines of library code a fix may add before a person has to look. */
export const MAX_CODE_LINES = 40;

const NOT_CODE = /(^|\/)(?:package(?:-lock)?|npm-shrinkwrap)\.json$|(^|\/)(?:pnpm-lock\.yaml|pnpm-workspace\.yaml|Cargo\.lock)$|\.md$/;

/**
 * Why the code a fix wrote is too much to go unreviewed, or undefined. Tests and the quality gate
 * cannot tell whether a new module or a long rewrite is the right answer to a broken test.
 */
export function largeCodeChange(diff: string): string | undefined {
  let added = 0;
  for (const section of diff.split(/^diff --git /m).slice(1)) {
    const lines = section.split("\n");
    const header = lines[0] as string;
    const path = header.slice(header.lastIndexOf(" b/") + 3);
    if (NOT_CODE.test(path) || TEST_FILE.test(path)) continue;
    if (lines.some((line) => line.startsWith("new file mode"))) return `it adds a new source file, ${path}`;
    const start = lines.findIndex((line) => line.startsWith("@@"));
    if (start !== -1) added += lines.slice(start).filter((line) => line.startsWith("+")).length;
  }
  return added > MAX_CODE_LINES ? `it adds ${added} lines of library code` : undefined;
}

export function checkIntegrity(diff: string): string[] {
  const problems: string[] = [];
  for (const section of diff.split(/^diff --git /m).slice(1)) {
    const lines = section.split("\n");
    const header = lines[0] as string;
    const path = header.slice(header.lastIndexOf(" b/") + 3);
    if (PROTECTED.test(path)) {
      problems.push(`${path}: changes what CI or the tests run`);
      continue;
    }
    if (!TEST_FILE.test(path)) continue;
    if (lines.some((line) => line.startsWith("deleted file mode"))) {
      problems.push(`${path}: test file deleted`);
      continue;
    }
    const start = lines.findIndex((line) => line.startsWith("@@"));
    const body = start === -1 ? [] : lines.slice(start);
    const added = body.filter((line) => line.startsWith("+")).map((line) => line.slice(1));
    const removed = body.filter((line) => line.startsWith("-")).map((line) => line.slice(1));
    for (const line of added.filter((text) => DISABLES.test(text))) {
      problems.push(`${path}: adds ${line.trim()}`);
    }
    for (const title of removedTitles(removed, added)) {
      problems.push(`${path}: removes the test "${title}"`);
    }
  }
  return problems;
}
