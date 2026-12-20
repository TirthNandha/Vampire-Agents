import { describe, expect, it } from "vitest";
import { changedTestLines, checkIntegrity, largeCodeChange } from "../../src/tools/integrity.js";

const change = (path: string, ...lines: string[]) =>
  [`diff --git a/${path} b/${path}`, "index 1..2 100644", `--- a/${path}`, `+++ b/${path}`, "@@ -1 +1 @@", ...lines].join(
    "\n"
  ) + "\n";

describe("changedTestLines", () => {
  it("lists a rewritten expectation with its replacement", () => {
    const diff = change("test/a.js", "-  equal(depth, 500)", "+  equal(depth, 32)", " })", "+it('new', fn)");
    expect(changedTestLines(diff)).toEqual(["# test/a.js", "-  equal(depth, 500)", "+  equal(depth, 32)"]);
  });

  it("ignores added tests, removed blank lines and library code", () => {
    const diff =
      change("test/a.js", "+it('new', fn)", " x", "-") +
      change("lib/a.js", "-old", "+new") +
      "diff --git a/test/b.js b/test/b.js\nold mode 100644\nnew mode 100755\n";
    expect(changedTestLines(diff)).toEqual([]);
  });
});

describe("largeCodeChange", () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `+line ${i}`);

  it("allows a small code fix, tests and manifests of any size", () => {
    const diff =
      change("lib/a.js", ...lines(40)) +
      change("test/a.js", ...lines(90)) +
      change("package.json", ...lines(90)) +
      change("npm-shrinkwrap.json", ...lines(90));
    expect(largeCodeChange(diff)).toBeUndefined();
    expect(largeCodeChange("diff --git a/lib/a.js b/lib/a.js\nold mode 100644\n")).toBeUndefined();
  });

  it("names a new source file or a long rewrite", () => {
    expect(largeCodeChange("diff --git a/lib/m.js b/lib/m.js\nnew file mode 100644\n")).toBe(
      "it adds a new source file, lib/m.js"
    );
    expect(largeCodeChange(change("lib/a.js", ...lines(41)))).toBe("it adds 41 lines of library code");
  });
});

describe("checkIntegrity", () => {
  it("accepts library and package.json changes, and an edited expectation", () => {
    const diff =
      change("package.json", '-"qs": "6.7.0"', '+"qs": "6.15.0"') +
      change("lib/express.js", "-it('not a test file', fn)") +
      change("test/express.json.js", "-  .expect(400, parseError('#rue'))", "+  .expect(400, parseError('#'))");
    expect(checkIntegrity(diff)).toEqual([]);
    expect(checkIntegrity("")).toEqual([]);
  });

  it("accepts a test that is rewritten under the same title", () => {
    const diff = change("test/a.js", "-it('works', function () {})", "+it('works', (done) => done())");
    expect(checkIntegrity(diff)).toEqual([]);
  });

  it.each([
    "it.skip('a', fn)",
    "describe.only('a', fn)",
    "it.todo('a')",
    "xit('a', fn)",
    "xtest('a', fn)",
    "xcontext('a', fn)",
    "xspecify('a', fn)",
    "xdescribe ('a', fn)",
    "  this.skip()"
  ])("rejects an added %s", (line) => {
    const problems = checkIntegrity(change("test/a.js", `+${line}`));
    expect(problems).toEqual([`test/a.js: adds ${line.trim()}`]);
  });

  it("rejects a removed or commented-out test", () => {
    const diff = change(
      "test/a.js",
      '-it("first", fn)',
      "-describe('group', fn)",
      "-  it('commented', fn)",
      "+// gone",
      "+  // it('commented', fn)",
      "-  // it('already dead', fn)"
    );
    expect(checkIntegrity(diff)).toEqual([
      'test/a.js: removes the test "first"',
      'test/a.js: removes the test "group"',
      'test/a.js: removes the test "commented"'
    ]);
  });

  it("rejects one of two equal titles disappearing", () => {
    const diff = change("lib/a.test.js", "-it('same', one)", "-it('same', two)", "+it('same', one)");
    expect(checkIntegrity(diff)).toEqual(['lib/a.test.js: removes the test "same"']);
  });

  it("rejects a deleted test file", () => {
    const diff = "diff --git a/test/a.js b/test/a.js\ndeleted file mode 100644\n--- a/test/a.js\n+++ /dev/null\n";
    expect(checkIntegrity(diff)).toEqual(["test/a.js: test file deleted"]);
  });

  it.each([
    ".github/workflows/ci.yml",
    ".github/known-failures.json",
    "sonar-project.properties",
    "test/mocha.opts",
    ".mocharc.json",
    "eslint.config.js",
    ".eslintrc.json",
    ".nycrc",
    ".c8rc.json"
  ])(
    "rejects a change to %s",
    (path) => {
      expect(checkIntegrity(change(path, "+x"))).toEqual([`${path}: changes what CI or the tests run`]);
    }
  );

  it("handles a change with no content lines", () => {
    expect(checkIntegrity("diff --git a/test/a.js b/test/a.js\nold mode 100644\nnew mode 100755\n")).toEqual([]);
  });
});
