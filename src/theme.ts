/**
 * The Doodle design system (.agents/skills/design-system), shared by the dashboard and the morning
 * report: light, paper-white pages with a few hand-drawn touches (wavy underlines, uneven corners,
 * dashed lines). Sky blue (#49B6E5) is under 3:1 on white, so it is only ever a fill, a border or an
 * underline; text and links use navy or ink. Status colours carry a tinted fill and ink text for the
 * same reason, and the `-text` shades are the AA-safe versions for the rare coloured word.
 */
export const FONT_LINKS =
  '<link rel="preconnect" href="https://fonts.googleapis.com">' +
  '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>' +
  '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Delius&family=Delius+Swash+Caps&family=JetBrains+Mono:wght@400;600&display=swap">';

export const THEME_CSS = `
:root{
  color-scheme:light;
  --color-primary:#49B6E5;--color-primary-soft:#E8F6FC;
  --color-secondary:#263D5B;--color-secondary-hover:#1B2C42;
  --color-text:#111827;--color-muted:#4B5563;
  --color-surface:#FFFFFF;--color-wash:#F7F9FB;--color-line:#E5E7EB;--color-ink:#263D5B;
  --color-success:#16A34A;--color-success-soft:#DCFCE7;--color-success-text:#15803D;
  --color-warning:#D97706;--color-warning-soft:#FEF3C7;--color-warning-text:#92400E;
  --color-danger:#DC2626;--color-danger-soft:#FEE2E2;--color-danger-text:#B91C1C;
  /* Swash capitals turn "CI" into "CJ", so body text uses plain Delius; Swash Caps is for display only */
  --font-primary:"Delius",system-ui,sans-serif;
  --font-display:"Delius Swash Caps","Delius",system-ui,sans-serif;
  --font-mono:"JetBrains Mono",ui-monospace,Menlo,monospace;
  --text-14:14px;--text-16:16px;--text-18:18px;--text-24:24px;--text-32:32px;--text-40:40px;
  --space-4:4px;--space-8:8px;--space-12:12px;--space-16:16px;--space-24:24px;--space-32:32px;
  --radius-sm:4px;--radius-md:8px;
  /* radius-md drawn by hand: each corner a little off */
  --radius-doodle:8px 10px 7px 11px / 10px 7px 11px 8px;
  --radius-pill:999px;
}
*{box-sizing:border-box}
body{margin:0;background:var(--color-surface);color:var(--color-text);font:var(--text-16)/1.55 var(--font-primary)}
code,pre,kbd{font-family:var(--font-mono);font-size:var(--text-14)}
a{color:var(--color-secondary);text-decoration:underline;text-decoration-color:var(--color-primary);text-decoration-thickness:2px;text-underline-offset:3px}
a:hover{text-decoration-color:var(--color-secondary)}
h1,h2,h3{font-family:var(--font-display);font-weight:400}
/* Delius has one weight, so emphasis is a highlighter stroke instead of faux bold */
strong,b{font-weight:400}
strong{background:linear-gradient(transparent 60%,rgb(73 182 229 / .35) 60%)}
:focus-visible{outline:2px solid var(--color-secondary);outline-offset:2px}
.badge{display:inline-flex;align-items:center;gap:var(--space-4);padding:0 var(--space-8);border:1.5px solid var(--color-line);border-radius:var(--radius-pill);background:var(--color-surface);color:var(--color-text);font-size:var(--text-14);line-height:1.6;white-space:nowrap}
.badge.ok,.badge.warn,.badge.err{padding-left:var(--space-8)}
.badge.ok::before,.badge.warn::before,.badge.err::before{content:"";width:8px;height:8px;border-radius:50%}
.badge.ok{background:var(--color-success-soft);border-color:var(--color-success)}.badge.ok::before{background:var(--color-success)}
.badge.warn{background:var(--color-warning-soft);border-color:var(--color-warning)}.badge.warn::before{background:var(--color-warning)}
.badge.err{background:var(--color-danger-soft);border-color:var(--color-danger)}.badge.err::before{background:var(--color-danger)}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
`;
