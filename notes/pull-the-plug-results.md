# Pull-the-plug results (task T5.4)

19 Dec 2026, commit `2512e02`, keyless demo (`scripts/pull-the-plug.sh --demo`), 12 made-up items, run five at a time.

| Run | Killed after | In progress at the kill | Finished before | Tirion run cut off | Pull requests / branches | Result |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 341 s | item 7, after upgrade | 6 | no | 12 / 12 | PASS |
| 2 | 295 s | item 6, fixing a broken test | 5 | yes | 12 / 12 | PASS |
| 3 | 167 s | item 4, triage | 3 | yes | 12 / 12 | PASS |
| 4 | 121 s | item 3, after upgrade | 2 | no | 12 / 12 | PASS |
| 5 | 353 s | item 7, after test | 6 | no | 12 / 12 | PASS |
| 6 | 158 s | item 3, after fix | 2 | no | 12 / 12 | PASS |
| 7 | 474 s | item 9, after fix | 8 | no | 12 / 12 | PASS |
| 8 | 345 s | item 7, after upgrade | 6 | no | 12 / 12 | PASS |
| 9 | 299 s | item 6, after a failing test | 5 | no | 12 / 12 | PASS |
| 10 | 170 s | item 4, triage | 3 | yes | 12 / 12 | PASS |

Every run logged a `RESUME` line, skipped the finished items, finished all 12 and left no Tirion process behind.

## Real runs against `express-nightshift`

| Run | Result |
| --- | --- |
| Killed after 308 s, waiting for CI | PASS. It exposed a chance test failure and repeated steps, both since fixed. |
| Planned kill at 429 s | FAIL: the night finished its new items after 318 s, so nothing was interrupted. |
| Killed after 195 s during a **real** headless Tirion `--mode build` (`gemini-4-neon`) fix on `body-parser 1.19.0 -> 1.20.9` (20 Dec 2026) | **PASS.** Confirmed detached `tirion` (PID 488292) outlived `SIGKILL` of the crew (PID 483546). On restart, the crew logged `RESUME unfinished night found; stopped 1 left-over process(es), 1 Tirion run(s) cut off`, skipped finished item 1 (`express.json() error wording`), skipped already-finished `triage` and `test` steps on item 2, re-ran `fix` cleanly (`1151/1155 passing`), opened 1 PR per branch (0 duplicates), and left 0 lingering Tirion processes. |

## Real run against `excalidraw`

| Run | Result |
| --- | --- |
| Stopped with Ctrl+C at 12:40:46 on 22 Dec 2026, 9.5 hours into the unattended night, while item 51/89 (`@types/react 19.0.10 -> 19.3.4`) was at the `gate` step with PR #52 open | **PASS.** Restarted with the same command; at 12:41:15 the crew logged `RESUME unfinished night found` and `RETRY item 51/89 ... running again after being cut off 1 time(s)`, skipped the 50 finished items, reported `draft-pr already done` and kept working on PR #52 (no duplicate PR). The night then finished all 89 items at 20:30. Log: [`runs/TirthNandha__excalidraw/2026-12-22/night-shift.log`](../runs/TirthNandha__excalidraw/2026-12-22/night-shift.log). |
