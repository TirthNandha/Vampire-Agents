import { describe, expect, it } from "vitest";
import { FONT_LINKS, THEME_CSS } from "../src/theme.js";

describe("Doodle theme", () => {
  it("is a light theme built from the design skill's tokens", () => {
    expect(THEME_CSS).toContain("color-scheme:light");
    for (const token of [
      "--color-primary:#49B6E5",
      "--color-secondary:#263D5B",
      "--color-text:#111827",
      "--color-surface:#FFFFFF",
      "--color-success:#16A34A",
      "--color-warning:#D97706",
      "--color-danger:#DC2626"
    ]) {
      expect(THEME_CSS).toContain(token);
    }
    for (const step of [14, 16, 18, 24, 32, 40]) expect(THEME_CSS).toContain(`--text-${step}:${step}px`);
    for (const step of [4, 8, 12, 16, 24, 32]) expect(THEME_CSS).toContain(`--space-${step}:${step}px`);
    expect(THEME_CSS).toContain("--radius-sm:4px;--radius-md:8px");
  });

  it("never uses the low-contrast sky blue as a text colour, and keeps a visible focus ring", () => {
    expect(THEME_CSS).not.toMatch(/(?:^|[;{])color:var\(--color-primary\)/);
    expect(THEME_CSS).toContain(":focus-visible{outline:2px solid var(--color-secondary)");
    expect(THEME_CSS).toContain("prefers-reduced-motion");
  });

  it("loads the skill's fonts", () => {
    expect(FONT_LINKS).toContain("family=Delius&");
    expect(FONT_LINKS).toContain("family=Delius+Swash+Caps");
    expect(THEME_CSS).toContain('--font-display:"Delius Swash Caps"');
    expect(FONT_LINKS).toContain("family=JetBrains+Mono");
  });
});
