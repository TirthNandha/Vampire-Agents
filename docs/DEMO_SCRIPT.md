# Demo video, 3 minutes or less (aim for 2:50)

Prepare: a normal terminal with a large font, the repository open, the draft PRs and SonarQube in browser tabs, a finished `morning-report.html`, and a Tirion session to show.

| Time | Show | Say |
| --- | --- | --- |
| 0:00-0:15 | The advisories of the old Express fork (`npm run nightshift -- plan`) | "Bots open upgrade PRs. People still fix the breakage and sort real risk from noise." |
| 0:15-0:45 | The Tirion session, then `git log --oneline` | "Built in Tirion, phase by phase. SonarQube checks every push." |
| 0:45-1:30 | A night's log scrolling; a triage line; a ready PR with the green gate; a needs-you PR with its comment | "Seven roles on Omega. When a fix changes what a test expects, it asks me instead." |
| 1:30-2:15 | **One take:** `npm run demo:pull-the-plug`, or `kill -9` on the real crew during a fix, then restart; the RESUME and skip lines; no duplicate PR | "Pull the plug. It carries on where it stopped." |
| 2:15-2:45 | `morning-report.html` | "Each claim links to its evidence, and failures come with their reasons." |
| 2:45-3:00 | Six hours of timestamps, the PR list, the gate | "Nothing was merged without me." |

The demo drill uses stand-ins for Tirion and the models: say so on screen if you record that one. Cut the wait in editing only outside the one-take section, or use `MIN_WAIT=20 MAX_WAIT=40`.
