import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { run } from "../src/cli.js";

function capture() {
  const lines: string[] = [];
  const errors: string[] = [];
  return {
    lines,
    errors,
    log: (line: string) => lines.push(line),
    error: (line: string) => errors.push(line)
  };
}

describe("run", () => {
  it("accepts the committed nightshift.config.json", () => {
    const out = capture();
    const file = fileURLToPath(new URL("../nightshift.config.json", import.meta.url));
    expect(run(file, {}, out)).toBe(0);
    expect(out.lines[0]).toContain("$10 per night, $1 per item");
    expect(out.errors).toEqual([]);
  });

  it("exits 1 and explains a config error", () => {
    const out = capture();
    expect(run("does-not-exist.json", {}, out)).toBe(1);
    expect(out.errors[0]).toContain("config error: cannot read does-not-exist.json");
  });

  it("does not swallow other errors", () => {
    const out = capture();
    out.log = () => {
      throw new TypeError("broken output");
    };
    const file = fileURLToPath(new URL("../nightshift.config.json", import.meta.url));
    expect(() => run(file, {}, out)).toThrow(TypeError);
  });
});
