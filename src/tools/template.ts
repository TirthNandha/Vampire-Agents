import { readFileSync } from "node:fs";

/** Fills the {{name}} places of a task template. A place with no value is a bug, so it throws. */
export function renderTask(file: string, values: Readonly<Record<string, string>>): string {
  return readFileSync(file, "utf8").replace(/\{\{(\w+)\}\}/g, (_match, key: string) => {
    const value = values[key];
    if (value === undefined) throw new Error(`${file}: no value for {{${key}}}`);
    return value;
  });
}
