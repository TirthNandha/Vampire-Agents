# Shift handover · TirthNandha/express-nightshift 2026-12-20

_They patched 14 while you slept and saved you 7 of the juicy decisions. You're welcome._

**14 PRs ready, 7 need your decision, 4 parked. Nothing was merged without you.**

**14** ready for you · **7** need your decision · **4** parked · **23** of 23 queued handled · **26** advisories in ready PRs · **$2.28** of $10.00 spent

> Tonight's gala opened with plenty of backstage drama: 1 upgrade broke on set and needed 10 Tirion runs to patch back together, while 29 major jumps stayed in the wings and 5 draft PRs, 2 shipped major upgrades, and 4 parked items still await your executive spotlight. Even so, we tackled all 23 queued packages with 0 crashes, steered 19 through SonarQube without a single objection, and teed up 14 pull requests addressing 26 advisories for your morning review. Take a bow, darling—we kept the show running all night and left every final cut strictly in your hands.

## While you were asleep (the 30-second brief)

- **Shift window & scope**: 2026-12-20T18:20:25+05:30 -> 2026-12-20T18:22:02+05:30 · scanned 52 packages, attempted 23, deferred 29 major/runtime jumps.
- **Packages updated & ready**: 14 pull requests cleared CI and SonarQube (handlebars, connect-redis, multiparty, morgan, +10 more).
- **Tirion code surgery**: 1 broken upgrade repaired by Tirion (finalhandler) across 10 headless Tirion runs.
- **SonarQube quality gate**: 19 pull requests analysed — 19 cleared, 0 blocked.
- **Crash & resume log**: ran start-to-finish with 0 crashes or interruptions.
- **Needs your attention**: 5 draft PRs to review (express.json() error wording, body-parser, qs, serve-static, +1 more) + 2 shipped major upgrades to plan (cookie, send); 4 items parked.

## Tonight's cast

- **The Scout** (Samuel L. Jackson — fed-up night-commander detective): "Enough is enough! 52 suspects walked into my office tonight. 29 could not be upgraded before sunrise without a major-version stunt, so I let them walk."
- **Triage** (Jenna Ortega — deadpan gothic analyst): "I stared into your dependency graph without blinking. 3 could really hurt you in production. 11 only work in development, so I made them an offer they could refuse — eternal irrelevance. 2 were above my pay grade; they are waiting on your desk."
- **The Tester** (Ryan Reynolds — sarcastic fourth-wall action hero): "Maximum effort. I ran the whole suite after every upgrade. 1 came back broken. I said I'd be back, and I came back with Tirion."
- **Tirion, the Fixer** (Robert Downey Jr. — smug genius mechanic): "I solve problems. Fixed 1 of 1. Everything I touched is waiting for your review, not merged — try not to smudge the craftsmanship."
- **The Gatekeeper** (Meryl Streep — icy editor-in-chief on the bridge): "19 pull requests came to my bridge. 14 crossed with CI and SonarQube on their side."
- **The Accountant** (Margot Robbie — glamorous Wall-Street CFO): "Show me the money, darling? $2.28 of $10.00 went on models; the other $7.72 is still yours."

## Awards of the night

- **Best Picture**: handlebars 4.0.14 -> 4.7.10, a critical advisory now one merge away from history. [PR #7](https://github.com/TirthNandha/express-nightshift/pull/7)
- **Best Comeback**: finalhandler, broken by its own upgrade and put back together by Tirion in 1 attempt. [PR #21](https://github.com/TirthNandha/express-nightshift/pull/21)
- **Biggest Glow-Up**: morgan jumped 3 minor versions in one night and still fits in its old major. [PR #10](https://github.com/TirthNandha/express-nightshift/pull/10)
- **Most Dramatic Exit**: mkdirp, who stormed off set: a fresh install already gets the fixed version, so there is nothing to change.
- **Lifetime Achievement**: the SonarQube quality gate, which judged 19 pull requests and found nothing to complain about. Suspicious, honestly.

## Ready to merge

- handlebars 4.0.14 -> 4.7.10 (critical, development only) [advisory](https://github.com/advisories/GHSA-q2c6-c6pm-g3gh) [PR #7](https://github.com/TirthNandha/express-nightshift/pull/7); reachability: not needed: development dependency only: it never ships; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/7/checks)
  - **Scope**: Transitive development-only dependency · chain: express > hbs > handlebars; express > istanbul > handlebars
  - **Advisory (high)**: Arbitrary Code Execution in handlebars (affects >=4.0.0 <4.5.3) — [view advisory](https://github.com/advisories/GHSA-q2c6-c6pm-g3gh)
  - **Advisory (high)**: Prototype Pollution in handlebars (affects >=4.0.0 <4.5.3) — [view advisory](https://github.com/advisories/GHSA-g9r4-xpmj-mj65)
  - **Advisory (moderate)**: Denial of Service in handlebars (affects >=4.0.0 <4.4.5) — [view advisory](https://github.com/advisories/GHSA-f52g-6jhx-586p)
  - **Advisory (critical)**: Remote code execution in handlebars when compiling templates (affects <4.7.7) — [view advisory](https://github.com/advisories/GHSA-f2jv-r9rf-7988)
  - **More advisories**: +15 additional advisories fixed by 4.7.10
  - **Reachability (Omega Triage + Tirion)**: not needed: development dependency only: it never ships
  - **Test suite vs. baseline**: 1146/1150 passing, 4 failing
  - **Verification**: [PR #7](https://github.com/TirthNandha/express-nightshift/pull/7) · [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/7/checks)
  - **Your move**: Safe to review and merge whenever you are ready.
- connect-redis 3.4.1 -> 3.4.2 (high, development only) [PR #8](https://github.com/TirthNandha/express-nightshift/pull/8); reachability: not needed: development dependency only: it never ships; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/8/checks)
  - **Scope**: Direct development-only dependency · chain: express > connect-redis
  - **Reachability (Omega Triage + Tirion)**: not needed: development dependency only: it never ships
  - **Test suite vs. baseline**: 1146/1150 passing, 4 failing
  - **Verification**: [PR #8](https://github.com/TirthNandha/express-nightshift/pull/8) · [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/8/checks)
  - **Your move**: Safe to review and merge whenever you are ready.
- multiparty 4.2.1 -> 4.3.1 (high, development only) [advisory](https://github.com/advisories/GHSA-65x3-rw7q-gx94) [PR #9](https://github.com/TirthNandha/express-nightshift/pull/9); reachability: not needed: development dependency only: it never ships; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/9/checks)
  - **Scope**: Direct development-only dependency · chain: express > multiparty
  - **Advisory (high)**: multiparty vulnerable to ReDoS via filename parsing (affects <=4.2.3) — [view advisory](https://github.com/advisories/GHSA-65x3-rw7q-gx94)
  - **Advisory (high)**: multiparty: Denial of Service via Prototype Pollution leads to Uncaught Exception (affects <=4.2.3) — [view advisory](https://github.com/advisories/GHSA-qxch-whhj-8956)
  - **Advisory (high)**: multiparty vulnerable to Denial of Service via Uncaught Exception in filename* parameter parsing (affects <=4.2.3) — [view advisory](https://github.com/advisories/GHSA-xh3c-6gcq-g4rv)
  - **Reachability (Omega Triage + Tirion)**: not needed: development dependency only: it never ships
  - **Test suite vs. baseline**: 1146/1150 passing, 4 failing
  - **Verification**: [PR #9](https://github.com/TirthNandha/express-nightshift/pull/9) · [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/9/checks)
  - **Your move**: Safe to review and merge whenever you are ready.
- morgan 1.9.1 -> 1.12.1 (moderate, development only) [advisory](https://github.com/advisories/GHSA-4vj7-5mj6-jm8m) [PR #10](https://github.com/TirthNandha/express-nightshift/pull/10); reachability: not needed: development dependency only: it never ships; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/10/checks)
  - **Scope**: Direct development-only dependency · chain: express > morgan
  - **Advisory (moderate)**: morgan vulnerable to Log Forging via unneutralized control characters in :remote-user (affects >=1.2.0 <=1.10.1) — [view advisory](https://github.com/advisories/GHSA-4vj7-5mj6-jm8m)
  - **Advisory (moderate)**: morgan vulnerable to Log Forging via unescaped Unicode line separators (affects <1.12.0) — [view advisory](https://github.com/advisories/GHSA-jxfw-x594-9x9m)
  - **Advisory (moderate)**: morgan vulnerable to Log Injection via unescaped double quote in quoted log fields (affects <1.12.1) — [view advisory](https://github.com/advisories/GHSA-9f6g-j8ch-79g4)
  - **Reachability (Omega Triage + Tirion)**: not needed: development dependency only: it never ships
  - **Test suite vs. baseline**: 1146/1150 passing, 4 failing
  - **Verification**: [PR #10](https://github.com/TirthNandha/express-nightshift/pull/10) · [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/10/checks)
  - **Your move**: Safe to review and merge whenever you are ready.
- cookie-session 1.3.3 -> 1.4.0 (low, development only) [PR #11](https://github.com/TirthNandha/express-nightshift/pull/11); reachability: not needed: development dependency only: it never ships; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/11/checks)
  - **Scope**: Direct development-only dependency · chain: express > cookie-session
  - **Reachability (Omega Triage + Tirion)**: not needed: development dependency only: it never ships
  - **Test suite vs. baseline**: 1146/1150 passing, 4 failing
  - **Verification**: [PR #11](https://github.com/TirthNandha/express-nightshift/pull/11) · [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/11/checks)
  - **Your move**: Safe to review and merge whenever you are ready.
- diff 3.5.0 -> 3.5.1 (low, development only) [advisory](https://github.com/advisories/GHSA-73rr-hh4g-fpgx) [PR #12](https://github.com/TirthNandha/express-nightshift/pull/12); reachability: not needed: development dependency only: it never ships; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/12/checks)
  - **Scope**: Transitive development-only dependency · chain: express > mocha > diff
  - **Advisory (low)**: jsdiff has a Denial of Service vulnerability in parsePatch and applyPatch (affects <3.5.1) — [view advisory](https://github.com/advisories/GHSA-73rr-hh4g-fpgx)
  - **Reachability (Omega Triage + Tirion)**: not needed: development dependency only: it never ships
  - **Test suite vs. baseline**: 1146/1150 passing, 4 failing
  - **Verification**: [PR #12](https://github.com/TirthNandha/express-nightshift/pull/12) · [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/12/checks)
  - **Your move**: Safe to review and merge whenever you are ready.
- express-session 1.16.1 -> 1.19.0 (low, development only) [PR #13](https://github.com/TirthNandha/express-nightshift/pull/13); reachability: not needed: development dependency only: it never ships; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/13/checks)
  - **Scope**: Direct development-only dependency · chain: express > express-session
  - **Reachability (Omega Triage + Tirion)**: not needed: development dependency only: it never ships
  - **Test suite vs. baseline**: 1146/1150 passing, 4 failing
  - **Verification**: [PR #13](https://github.com/TirthNandha/express-nightshift/pull/13) · [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/13/checks)
  - **Your move**: Safe to review and merge whenever you are ready.
- content-disposition 0.5.3 -> 0.5.4 [PR #14](https://github.com/TirthNandha/express-nightshift/pull/14); reachability: not needed: no advisory to triage; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/14/checks)
  - **Scope**: Direct production (ships) dependency · chain: express > content-disposition
  - **Reachability (Omega Triage + Tirion)**: not needed: no advisory to triage
  - **Test suite vs. baseline**: 1146/1150 passing, 4 failing
  - **Verification**: [PR #14](https://github.com/TirthNandha/express-nightshift/pull/14) · [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/14/checks)
  - **Your move**: Safe to review and merge whenever you are ready.
- merge-descriptors 1.0.1 -> 1.0.3 [PR #15](https://github.com/TirthNandha/express-nightshift/pull/15); reachability: not needed: no advisory to triage; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/15/checks)
  - **Scope**: Direct production (ships) dependency · chain: express > merge-descriptors
  - **Reachability (Omega Triage + Tirion)**: not needed: no advisory to triage
  - **Test suite vs. baseline**: 1146/1150 passing, 4 failing
  - **Verification**: [PR #15](https://github.com/TirthNandha/express-nightshift/pull/15) · [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/15/checks)
  - **Your move**: Safe to review and merge whenever you are ready.
- on-finished 2.3.0 -> 2.4.2 [PR #16](https://github.com/TirthNandha/express-nightshift/pull/16); reachability: not needed: no advisory to triage; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/16/checks)
  - **Scope**: Direct production (ships) dependency · chain: express > body-parser > on-finished; express > finalhandler > on-finished; express > morgan > on-finished
  - **Reachability (Omega Triage + Tirion)**: not needed: no advisory to triage
  - **Test suite vs. baseline**: 1146/1150 passing, 4 failing
  - **Verification**: [PR #16](https://github.com/TirthNandha/express-nightshift/pull/16) · [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/16/checks)
  - **Your move**: Safe to review and merge whenever you are ready.
- range-parser 1.2.1 -> 1.3.0 [PR #17](https://github.com/TirthNandha/express-nightshift/pull/17); reachability: not needed: no advisory to triage; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/17/checks)
  - **Scope**: Direct production (ships) dependency · chain: express > range-parser; express > send > range-parser
  - **Reachability (Omega Triage + Tirion)**: not needed: no advisory to triage
  - **Test suite vs. baseline**: 1146/1150 passing, 4 failing
  - **Verification**: [PR #17](https://github.com/TirthNandha/express-nightshift/pull/17) · [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/17/checks)
  - **Your move**: Safe to review and merge whenever you are ready.
- safe-buffer 5.1.2 -> 5.2.1 [PR #18](https://github.com/TirthNandha/express-nightshift/pull/18); reachability: not needed: no advisory to triage; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/18/checks)
  - **Scope**: Direct production (ships) dependency · chain: express > content-disposition > safe-buffer; express > eslint > concat-stream > readable-stream > safe-buffer; express > eslint > concat-stream > readable-stream > string_decoder > safe-buffer
  - **Reachability (Omega Triage + Tirion)**: not needed: no advisory to triage
  - **Test suite vs. baseline**: 1146/1150 passing, 4 failing
  - **Verification**: [PR #18](https://github.com/TirthNandha/express-nightshift/pull/18) · [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/18/checks)
  - **Your move**: Safe to review and merge whenever you are ready.
- setprototypeof 1.1.1 -> 1.2.0 [PR #19](https://github.com/TirthNandha/express-nightshift/pull/19); reachability: not needed: no advisory to triage; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/19/checks)
  - **Scope**: Direct production (ships) dependency · chain: express > body-parser > http-errors > setprototypeof; express > setprototypeof
  - **Reachability (Omega Triage + Tirion)**: not needed: no advisory to triage
  - **Test suite vs. baseline**: 1146/1150 passing, 4 failing
  - **Verification**: [PR #19](https://github.com/TirthNandha/express-nightshift/pull/19) · [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/19/checks)
  - **Your move**: Safe to review and merge whenever you are ready.
- supertest 3.3.0 -> 3.4.2 [PR #20](https://github.com/TirthNandha/express-nightshift/pull/20); reachability: not needed: no advisory to triage; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/20/checks)
  - **Scope**: Direct development-only dependency · chain: express > supertest
  - **Reachability (Omega Triage + Tirion)**: not needed: no advisory to triage
  - **Test suite vs. baseline**: 1146/1150 passing, 4 failing
  - **Verification**: [PR #20](https://github.com/TirthNandha/express-nightshift/pull/20) · [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/20/checks)
  - **Your move**: Safe to review and merge whenever you are ready.

## Needs you

- express.json() error wording 4 failing tests -> passing [PR #3](https://github.com/TirthNandha/express-nightshift/pull/3): it changes what existing tests expect, so a person must approve it. Suggested: read the changed test lines in the PR comment, then merge or close; tests: 1150/1150 passing, 0 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/3/checks)
  - **Scope**: Baseline test-expectation alignment
  - **Reachability (Omega Triage + Tirion)**: not needed: no advisory to triage
  - **Test suite vs. baseline**: 1150/1150 passing, 0 failing
  - **Verification**: [PR #3](https://github.com/TirthNandha/express-nightshift/pull/3) · [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/3/checks)
  - **Your move**: read the changed test lines in the PR comment, then merge or close
- body-parser 1.19.0 -> 1.20.9 (high, ships) [advisory](https://github.com/advisories/GHSA-qwcr-r2fm-qrc7) [PR #2](https://github.com/TirthNandha/express-nightshift/pull/2): it changes what existing tests expect, so a person must approve it. Suggested: read the changed test lines in the PR comment, then merge or close; tests: 1152/1156 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/2/checks)
  - **Scope**: Direct production (ships) dependency · chain: express > body-parser
  - **Advisory (high)**: body-parser vulnerable to denial of service when url encoding is enabled (affects <1.20.3) — [view advisory](https://github.com/advisories/GHSA-qwcr-r2fm-qrc7)
  - **Advisory (low)**: body-parser vulnerable to denial of service when invalid limit value silently disables size enforcement (affects <1.20.6) — [view advisory](https://github.com/advisories/GHSA-v422-hmwv-36x6)
  - **Advisory (high)**: body-parser vulnerable to Denial of Service via trailing bytes after a compressed request body (affects <1.20.9) — [view advisory](https://github.com/advisories/GHSA-27r3-jxmh-p828)
  - **Reachability (Omega Triage + Tirion)**: reachable: Express directly exposes body-parser's json, raw, text, and urlencoded parsers without wrapping or restricting options, leaving all three DoS paths reachable.
  - **Test suite vs. baseline**: 1152/1156 passing, 4 failing
  - **Verification**: [PR #2](https://github.com/TirthNandha/express-nightshift/pull/2) · [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/2/checks)
  - **Your move**: read the changed test lines in the PR comment, then merge or close
- qs 6.7.0 -> 6.17.2 (high, ships) [advisory](https://github.com/advisories/GHSA-hrpp-h998-j3pp) [PR #6](https://github.com/TirthNandha/express-nightshift/pull/6): it adds a new source file, lib/middleware/urlencoded.js, so a person must review the code. Suggested: review the new code, or close the PR and upgrade by hand; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/6/checks)
  - **Scope**: Direct production (ships) dependency · chain: express > body-parser > qs; express > qs; express > supertest > superagent > qs
  - **Advisory (high)**: qs vulnerable to Prototype Pollution (affects >=6.7.0 <6.7.3) — [view advisory](https://github.com/advisories/GHSA-hrpp-h998-j3pp)
  - **Advisory (low)**: qs's arrayLimit bypass in comma parsing allows denial of service (affects >=6.7.0 <=6.14.1) — [view advisory](https://github.com/advisories/GHSA-w7fw-mjwx-w883)
  - **Advisory (moderate)**: qs's arrayLimit bypass in its bracket notation allows DoS via memory exhaustion (affects <6.14.1) — [view advisory](https://github.com/advisories/GHSA-6rw7-vpxm-498p)
  - **Advisory (moderate)**: qs: Denial of Service via Attacker Controlled isBuffer (affects >=2.2.5 <6.16.0) — [view advisory](https://github.com/advisories/GHSA-4mjr-xmp4-gh2g)
  - **More advisories**: +1 additional advisories fixed by 6.17.2
  - **Reachability (Omega Triage + Tirion)**: reachable: Express's default extended query parser and body-parser's urlencoded middleware call qs.parse on untrusted request query strings and bodies with allowPrototypes enabled, making the prototype pollution and bracket-notation arrayLimit bypass advisories reachable.
  - **Test suite vs. baseline**: 1146/1150 passing, 4 failing
  - **Verification**: [PR #6](https://github.com/TirthNandha/express-nightshift/pull/6) · [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/6/checks)
  - **Your move**: review the new code, or close the PR and upgrade by hand
- serve-static 1.14.1 -> 1.16.3 (low, ships) [advisory](https://github.com/advisories/GHSA-cm22-4g7w-348p) [PR #5](https://github.com/TirthNandha/express-nightshift/pull/5): it changes what existing tests expect, so a person must approve it. Suggested: read the changed test lines in the PR comment, then merge or close; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/5/checks)
  - **Scope**: Direct production (ships) dependency · chain: express > serve-static
  - **Advisory (low)**: serve-static vulnerable to template injection that can lead to XSS (affects <1.16.0) — [view advisory](https://github.com/advisories/GHSA-cm22-4g7w-348p)
  - **Reachability (Omega Triage + Tirion)**: reachable: Express directly exposes serve-static via express.static without wrapping or disabling its default directory redirect behavior, making the vulnerable redirect HTML generation path reachable.
  - **Test suite vs. baseline**: 1146/1150 passing, 4 failing
  - **Verification**: [PR #5](https://github.com/TirthNandha/express-nightshift/pull/5) · [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/5/checks)
  - **Your move**: read the changed test lines in the PR comment, then merge or close
- finalhandler 1.1.2 -> 1.3.2 [PR #21](https://github.com/TirthNandha/express-nightshift/pull/21): it adds 88 lines of library code, so a person must review the code. Suggested: review the new code, or close the PR and upgrade by hand; tests: 1149/1153 passing, 4 failing; Tirion fixed the break in 1 attempt; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/21/checks)
  - **Scope**: Direct production (ships) dependency · chain: express > finalhandler
  - **Reachability (Omega Triage + Tirion)**: not needed: no advisory to triage
  - **Test suite vs. baseline**: 1149/1153 passing, 4 failing
  - **Tirion Fixer**: repaired the break in 1 attempt
  - **Verification**: [PR #21](https://github.com/TirthNandha/express-nightshift/pull/21) · [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/21/checks)
  - **Your move**: review the new code, or close the PR and upgrade by hand
- cookie 0.3.1 (low): no fix for 0.4.0, 0.3.1 without a new major version; Triage: RISKY: cookie 0.3.1 cannot be upgraded overnight without a new major version.. Suggested: plan this upgrade by hand
  - **Why it waited for morning**: no fix for 0.4.0, 0.3.1 without a new major version; Triage: RISKY: cookie 0.3.1 cannot be upgraded overnight without a new major version.
  - **Your move**: plan this major/runtime upgrade manually on a dedicated branch.
- send 0.17.1 (low): no fix for 0.17.1 without a new major version; Triage: send 0.17.1 cannot be upgraded overnight: no fix for 0.17.1 without a new major version.. Suggested: plan this upgrade by hand
  - **Why it waited for morning**: no fix for 0.17.1 without a new major version; Triage: send 0.17.1 cannot be upgraded overnight: no fix for 0.17.1 without a new major version.
  - **Your move**: plan this major/runtime upgrade manually on a dedicated branch.

## Tried and failed

- mkdirp 0.5.1 -> 0.5.6 (critical, development only): a fresh install already gets the fixed version, so there is nothing to change
  - **Scope**: Transitive development-only dependency · chain: express > eslint > file-entry-cache > flat-cache > write > mkdirp; express > eslint > mkdirp; express > istanbul > mkdirp
  - **Reachability (Omega Triage + Tirion)**: not needed: development dependency only: it never ships
  - **Your move**: Parked cleanly with no broken changes pushed (a fresh install already gets the fixed version, so there is nothing to change).
- minimatch 3.0.4 -> 3.1.5 (high, development only) [advisory](https://github.com/advisories/GHSA-f8q6-p94x-37v3): still vulnerable after an override: 3.0.4
  - **Scope**: Transitive development-only dependency · chain: express > eslint > glob > minimatch; express > istanbul > glob > minimatch; express > mocha > glob > minimatch
  - **Advisory (high)**: minimatch ReDoS vulnerability (affects <3.0.5) — [view advisory](https://github.com/advisories/GHSA-f8q6-p94x-37v3)
  - **Advisory (high)**: minimatch has a ReDoS via repeated wildcards with non-matching literal in pattern (affects <3.1.3) — [view advisory](https://github.com/advisories/GHSA-3ppc-4f35-3m26)
  - **Advisory (high)**: minimatch has ReDoS: matchOne() combinatorial backtracking via multiple non-adjacent GLOBSTAR segments (affects <3.1.3) — [view advisory](https://github.com/advisories/GHSA-7r86-cg39-jmmj)
  - **Advisory (high)**: minimatch ReDoS: nested *() extglobs generate catastrophically backtracking regular expressions (affects <3.1.4) — [view advisory](https://github.com/advisories/GHSA-23c5-xmqv-rm74)
  - **Reachability (Omega Triage + Tirion)**: not needed: development dependency only: it never ships
  - **Your move**: Parked cleanly with no broken changes pushed (still vulnerable after an override: 3.0.4).
- rimraf 2.6.3 -> 2.7.1 (moderate, development only): npm did not install rimraf 2.7.1
  - **Scope**: Transitive development-only dependency · chain: express > eslint > file-entry-cache > flat-cache > rimraf
  - **Reachability (Omega Triage + Tirion)**: not needed: development dependency only: it never ships
  - **Your move**: Parked cleanly with no broken changes pushed (npm did not install rimraf 2.7.1).
- on-headers 1.0.2 -> 1.1.0 (low, development only) [advisory](https://github.com/advisories/GHSA-76c9-3jph-rj3q): still vulnerable after an override: 1.0.2, 1.0.2
  - **Scope**: Transitive development-only dependency · chain: express > cookie-session > on-headers; express > express-session > on-headers; express > morgan > on-headers
  - **Advisory (low)**: on-headers is vulnerable to http response header manipulation (affects <1.1.0) — [view advisory](https://github.com/advisories/GHSA-76c9-3jph-rj3q)
  - **Reachability (Omega Triage + Tirion)**: not needed: development dependency only: it never ships
  - **Your move**: Parked cleanly with no broken changes pushed (still vulnerable after an override: 1.0.2, 1.0.2).

## Not urgent

- ajv 4.11.8 (moderate): no fix for 4.11.8 without a new major version (never ships)
- ejs 2.6.1 (critical): no fix for 2.6.1 without a new major version (never ships)
- eslint 2.13.1 (moderate): only fixed through glob, shelljs (never ships)
- flat-cache 1.3.4 (moderate): only fixed through rimraf (never ships)
- glob 5.0.15 (moderate): no fix for 7.2.3, 5.0.15, 7.1.2 without a new major version (never ships)
- hbs 4.0.4 (critical): no fix for 4.0.4 without a new major version (never ships)
- istanbul 0.4.5 (moderate): only fixed through glob (never ships)
- marked 0.6.2 (high): no fix for 0.6.2 without a new major version (never ships)
- minimist 0.0.8 (critical): no fix for 0.0.8, 0.0.10 without a new major version (never ships)
- mocha 5.2.0 (critical): only fixed through diff, glob, minimatch, mkdirp (never ships)
- optimist 0.6.1 (critical): only fixed through minimist (never ships)
- redis 2.8.0 (high): no fix for 2.8.0 without a new major version (never ships)
- shelljs 0.6.1 (high): no fix for 0.6.1 without a new major version (never ships)
- table 3.8.3 (moderate): only fixed through ajv (never ships)
- array-flatten 1.1.1: only a new major version is newer
- content-type 1.0.5: only a new major version is newer
- cookie-signature 1.0.6: needs Node >=6.6.0, but the project supports >= 0.10.0
- debug 2.6.9: only a new major version is newer
- depd 1.1.2: only a new major version is newer
- encodeurl 1.0.4: only a new major version is newer
- etag 1.8.1: only a new major version is newer
- fresh 0.5.2: only a new major version is newer
- methods 1.1.2: only a new major version is newer
- path-to-regexp 0.1.13: only a new major version is newer
- statuses 1.5.0: only a new major version is newer
- type-is 1.6.18: only a new major version is newer
- vary 1.1.2: only a new major version is newer

## Runtime health

- .travis.yml includes 12 end-of-life Node versions (1.8, 2.5 … 12.3; active LTS is Node 26) ([endoflife.date](https://endoflife.date/nodejs))
- appveyor.yml includes 12 end-of-life Node versions (1.8, 2.5 … 12.3; active LTS is Node 26) ([endoflife.date](https://endoflife.date/nodejs))

## Night stats

- From 2026-12-20T18:20:25+05:30 to 2026-12-20T18:22:02+05:30
- 23 items handled of 23 queued
- 10 Tirion runs, $2.28 of $10.00 spent
- 0 restarts survived, 0 items picked up again after being cut off

