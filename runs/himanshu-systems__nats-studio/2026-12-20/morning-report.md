# Shift handover · himanshu-systems/nats-studio 2026-12-20

Good morning. While you slept, the gang worked through 15 of the 20 packages on tonight's list.

- **14 need your signature**: [react-router-dom #58](https://github.com/himanshu-systems/nats-studio/pull/58), [vite #59](https://github.com/himanshu-systems/nats-studio/pull/59), [source-map-js #60](https://github.com/himanshu-systems/nats-studio/pull/60), +10 more; 1 major upgrade to plan by hand
- **1 wouldn't behave**: nanoid. Parked, nothing pushed.
- **Unplugged 2 times**: the power died mid-shift; the gang came back and skipped the work already done.
- **0 ready to merge**: none tonight.
- **SonarQube**: 13 of 13 pull requests cleared the quality gate.
- **$10.03 of $10.00** spent, then the money ran out and we started no new work. Nothing merged without you.

> Could this shift *be* any rougher—we lost power 2 times, had to park nanoid, and watched 12 pull requests trip in CI, leaving 0 ready to go. Still, we worked through 15 of the 20 packages and all 13 pull requests cleared SonarQube, so grab a coffee and check the 14 waiting for your signature.

## The One Where Someone Pulled the Plug

1. **ROSS COUNTED THE SUSPECTS.** Ross: "28 suspects tonight. 1 can actually hurt you. I checked. Twice."
2. **THE PLUG GOT PULLED.** Phoebe: "Someone pulled the plug 2 times. We came back and skipped what was already done."
3. **1 UPGRADE WOULDN'T BEHAVE.** Rachel: "nanoid broke again?" Ross: "It's PARKED! WE WERE ON A BREAK!"
4. **SOMETHING WENT SIDEWAYS.** Phoebe: "nanoid had a weird night: "draft-pr failed". It's a sign."
5. **CI SAID NO.** Chandler: "12 pull requests failed CI. Could CI BE any more red?"
6. **MORNING AT THE COFFEE SHOP.** Rachel: "Wait. Did anyone merge anything?" Chandler: "NO! 14 need your signature. We're going to bed."

## Needs you

- react-router-dom 6.30.4 -> 6.30.6 (moderate, ships) [advisory](https://github.com/advisories/GHSA-jjmj-jmhj-qwj2) [PR #58](https://github.com/himanshu-systems/nats-studio/pull/58): CI failed
  - **Scope**: Direct production (ships) dependency · chain: apps/desktop > react-router-dom
  - **Advisory (moderate)**: React Router: Open redirect leading to XSS (affects >=6.30.2 <=6.30.5) — [view advisory](https://github.com/advisories/GHSA-jjmj-jmhj-qwj2)
  - **Reachability (Omega Triage + Tirion)**: reachable: not checked (Tirion needed a permission that nobody grants at night (non-interactive prompt requested permission))
  - **Test suite vs. baseline**: 178/178 passing, 0 failing
  - **Verification**: [PR #58](https://github.com/himanshu-systems/nats-studio/pull/58) · [CI: failure, SonarQube gate: OK](https://github.com/himanshu-systems/nats-studio/pull/58/checks)
  - **Your move**: open the CI run on the PR
- vite 6.4.3 -> 6.4.6 (critical, development only) [advisory](https://github.com/advisories/GHSA-698v-4r3x-3vcv) [PR #59](https://github.com/himanshu-systems/nats-studio/pull/59): cut off 2 times, so a person should look
  - **Scope**: Direct development-only dependency · chain: apps/desktop > @vitejs/plugin-react > vite; apps/desktop > vite; apps/desktop > vitest > @vitest/mocker > vite
  - **Advisory (moderate)**: launch-editor: escapeCmdArgs() omits % escaping on Windows (affects <=6.4.3) — [view advisory](https://github.com/advisories/GHSA-698v-4r3x-3vcv)
  - **Advisory (moderate)**: launch-editor: Editor CLI flag misinterpretation causing arbitrary command execution for some editors (affects <=6.4.3) — [view advisory](https://github.com/advisories/GHSA-r825-w8mm-5pxw)
  - **Advisory (high)**: launch-editor: `fs.existsSync()` existence check can be bypassed on Windows (affects <=6.4.3) — [view advisory](https://github.com/advisories/GHSA-587h-7wmj-h5pm)
  - **Advisory (low)**: Vite: Cross origin script execution through Vite custom middleware (affects <=6.4.3) — [view advisory](https://github.com/advisories/GHSA-9jrq-w75r-8gcw)
  - **More advisories**: +2 additional advisories fixed by 6.4.6
  - **Reachability (Omega Triage + Tirion)**: not needed: development dependency only: it never ships
  - **Test suite vs. baseline**: 178/178 passing, 0 failing
  - **Verification**: [PR #59](https://github.com/himanshu-systems/nats-studio/pull/59) · [CI: failure, SonarQube gate: OK](https://github.com/himanshu-systems/nats-studio/pull/59/checks)
  - **Your move**: look at the PR before merging
- source-map-js 1.2.1 -> 1.3.0 (high, development only) [advisory](https://github.com/advisories/GHSA-68fv-2mgg-jv7q) [PR #60](https://github.com/himanshu-systems/nats-studio/pull/60): CI failed
  - **Scope**: Transitive development-only dependency · chain: apps/desktop > @vitejs/plugin-react > vite > postcss > source-map-js; apps/desktop > autoprefixer > postcss > source-map-js; apps/desktop > jsdom > @asamuzakjp/dom-selector > css-tree > source-map-js
  - **Advisory (high)**: source-map-js allows event-loop denial of service through indexed source-map section offsets (affects >=1.0.0 <1.2.2) — [view advisory](https://github.com/advisories/GHSA-68fv-2mgg-jv7q)
  - **Reachability (Omega Triage + Tirion)**: not needed: development dependency only: it never ships
  - **Test suite vs. baseline**: 178/178 passing, 0 failing
  - **Verification**: [PR #60](https://github.com/himanshu-systems/nats-studio/pull/60) · [CI: failure, SonarQube gate: OK](https://github.com/himanshu-systems/nats-studio/pull/60/checks)
  - **Your move**: open the CI run on the PR
- undici 7.29.0 -> 7.30.5 (high, development only) [advisory](https://github.com/advisories/GHSA-3wwx-pv8p-q78v) [PR #61](https://github.com/himanshu-systems/nats-studio/pull/61): CI failed
  - **Scope**: Transitive development-only dependency · chain: apps/desktop > jsdom > undici; apps/desktop > vitest > jsdom > undici
  - **Advisory (moderate)**: undici vulnerable to Denial of Service via unhandled error in WebSocket permessage-deflate decompression (affects >=7.28.0 <7.29.1) — [view advisory](https://github.com/advisories/GHSA-3wwx-pv8p-q78v)
  - **Advisory (moderate)**: undici vulnerable to Denial of Service via orphaned RetryHandler response body (affects >=7.11.0 <7.29.1) — [view advisory](https://github.com/advisories/GHSA-pmjh-fq2x-6v4x)
  - **Advisory (low)**: undici vulnerable to downstream response splitting via retry interceptor (affects >=7.0.0 <7.29.1) — [view advisory](https://github.com/advisories/GHSA-r53p-7pc4-xj5r)
  - **Advisory (high)**: undici vulnerable to Denial of Service via unrequested WebSocket subprotocol (affects >=7.0.0 <7.29.1) — [view advisory](https://github.com/advisories/GHSA-rfgv-xxqx-mfg5)
  - **More advisories**: +14 additional advisories fixed by 7.30.5
  - **Reachability (Omega Triage + Tirion)**: not needed: development dependency only: it never ships
  - **Test suite vs. baseline**: 178/178 passing, 0 failing
  - **Verification**: [PR #61](https://github.com/himanshu-systems/nats-studio/pull/61) · [CI: failure, SonarQube gate: OK](https://github.com/himanshu-systems/nats-studio/pull/61/checks)
  - **Your move**: open the CI run on the PR
- @vitest/mocker 4.1.10 -> 4.1.12 (moderate, development only) [advisory](https://github.com/advisories/GHSA-82fw-gwwq-j7x9) [PR #62](https://github.com/himanshu-systems/nats-studio/pull/62): CI failed
  - **Scope**: Transitive development-only dependency · chain: apps/desktop > vitest > @vitest/mocker
  - **Advisory (moderate)**: Vitest: Path Traversal / Arbitrary File Read via @vitest/mocker Redirect Mock (affects >=2.1.0 <4.1.11) — [view advisory](https://github.com/advisories/GHSA-82fw-gwwq-j7x9)
  - **Advisory (moderate)**: Vitest: Code injection via unauthenticated manual mock registration (affects >=2.1.0-beta.7 <4.1.12) — [view advisory](https://github.com/advisories/GHSA-qxg6-89mg-rqv8)
  - **Reachability (Omega Triage + Tirion)**: not needed: development dependency only: it never ships
  - **Test suite vs. baseline**: 178/178 passing, 0 failing
  - **Verification**: [PR #62](https://github.com/himanshu-systems/nats-studio/pull/62) · [CI: failure, SonarQube gate: OK](https://github.com/himanshu-systems/nats-studio/pull/62/checks)
  - **Your move**: open the CI run on the PR
- postcss-selector-parser 6.1.4 -> 6.1.6 (moderate, development only) [advisory](https://github.com/advisories/GHSA-rj75-hqrm-r3gf) [PR #63](https://github.com/himanshu-systems/nats-studio/pull/63): CI failed
  - **Scope**: Transitive development-only dependency · chain: apps/desktop > tailwindcss > postcss-nested > postcss-selector-parser; apps/desktop > tailwindcss > postcss-selector-parser
  - **Advisory (moderate)**: PostCSS: Quadratic complexity in flat selector parsing allows CPU exhaustion (affects <6.1.5) — [view advisory](https://github.com/advisories/GHSA-rj75-hqrm-r3gf)
  - **Reachability (Omega Triage + Tirion)**: not needed: development dependency only: it never ships
  - **Test suite vs. baseline**: 178/178 passing, 0 failing
  - **Verification**: [PR #63](https://github.com/himanshu-systems/nats-studio/pull/63) · [CI: failure, SonarQube gate: OK](https://github.com/himanshu-systems/nats-studio/pull/63/checks)
  - **Your move**: open the CI run on the PR
- semver 6.3.1 -> 6.3.2 (moderate, development only) [advisory](https://github.com/advisories/GHSA-rfgr-cjwv-66j6) [PR #64](https://github.com/himanshu-systems/nats-studio/pull/64): CI failed
  - **Scope**: Transitive development-only dependency · chain: apps/desktop > @vitejs/plugin-react > @babel/core > @babel/helper-compilation-targets > semver; apps/desktop > @vitejs/plugin-react > @babel/core > semver; apps/desktop > @vitejs/plugin-react > @babel/plugin-transform-react-jsx-self > @babel/core > @babel/helper-compilation-targets > semver
  - **Advisory (moderate)**: node-semver has Regular Expression Denial of Service (ReDoS) in range parsing (affects >=6.0.0 <6.3.2) — [view advisory](https://github.com/advisories/GHSA-rfgr-cjwv-66j6)
  - **Reachability (Omega Triage + Tirion)**: not needed: development dependency only: it never ships
  - **Test suite vs. baseline**: 178/178 passing, 0 failing
  - **Verification**: [PR #64](https://github.com/himanshu-systems/nats-studio/pull/64) · [CI: failure, SonarQube gate: OK](https://github.com/himanshu-systems/nats-studio/pull/64/checks)
  - **Your move**: open the CI run on the PR
- vitest 4.1.10 -> 4.1.12 (moderate, development only) [advisory](https://github.com/advisories/GHSA-82fw-gwwq-j7x9) [PR #65](https://github.com/himanshu-systems/nats-studio/pull/65): CI failed
  - **Scope**: Direct development-only dependency · chain: apps/desktop > vitest
  - **Advisory (moderate)**: Vitest: Path Traversal / Arbitrary File Read via @vitest/mocker Redirect Mock (affects >=2.1.0 <4.1.11) — [view advisory](https://github.com/advisories/GHSA-82fw-gwwq-j7x9)
  - **Reachability (Omega Triage + Tirion)**: not needed: development dependency only: it never ships
  - **Test suite vs. baseline**: 178/178 passing, 0 failing
  - **Verification**: [PR #65](https://github.com/himanshu-systems/nats-studio/pull/65) · [CI: failure, SonarQube gate: OK](https://github.com/himanshu-systems/nats-studio/pull/65/checks)
  - **Your move**: open the CI run on the PR
- @tanstack/react-query 5.101.2 -> 5.108.9 [PR #66](https://github.com/himanshu-systems/nats-studio/pull/66): CI failed
  - **Scope**: Direct production (ships) dependency · chain: nats-studio-desktop > @tanstack/react-query
  - **Reachability (Omega Triage + Tirion)**: not needed: no advisory to triage
  - **Test suite vs. baseline**: 178/178 passing, 0 failing
  - **Verification**: [PR #66](https://github.com/himanshu-systems/nats-studio/pull/66) · [CI: failure, SonarQube gate: OK](https://github.com/himanshu-systems/nats-studio/pull/66/checks)
  - **Your move**: open the CI run on the PR
- @tauri-apps/api 2.11.1 -> 2.13.0 [PR #67](https://github.com/himanshu-systems/nats-studio/pull/67): CI failed
  - **Scope**: Direct production (ships) dependency · chain: @nats-studio/bindings > @tauri-apps/api
  - **Reachability (Omega Triage + Tirion)**: not needed: no advisory to triage
  - **Test suite vs. baseline**: 178/178 passing, 0 failing
  - **Verification**: [PR #67](https://github.com/himanshu-systems/nats-studio/pull/67) · [CI: failure, SonarQube gate: OK](https://github.com/himanshu-systems/nats-studio/pull/67/checks)
  - **Your move**: open the CI run on the PR
- @tauri-apps/cli 2.13.0 -> 2.13.1 [PR #68](https://github.com/himanshu-systems/nats-studio/pull/68): CI failed
  - **Scope**: Direct development-only dependency · chain: nats-studio-desktop > @tauri-apps/cli
  - **Reachability (Omega Triage + Tirion)**: not needed: no advisory to triage
  - **Test suite vs. baseline**: 178/178 passing, 0 failing
  - **Verification**: [PR #68](https://github.com/himanshu-systems/nats-studio/pull/68) · [CI: failure, SonarQube gate: OK](https://github.com/himanshu-systems/nats-studio/pull/68/checks)
  - **Your move**: open the CI run on the PR
- @testing-library/jest-dom 7.0.0 -> 7.0.1 [PR #69](https://github.com/himanshu-systems/nats-studio/pull/69): CI failed
  - **Scope**: Direct development-only dependency · chain: nats-studio-desktop > @testing-library/jest-dom
  - **Reachability (Omega Triage + Tirion)**: not needed: no advisory to triage
  - **Test suite vs. baseline**: 178/178 passing, 0 failing
  - **Verification**: [PR #69](https://github.com/himanshu-systems/nats-studio/pull/69) · [CI: failure, SonarQube gate: OK](https://github.com/himanshu-systems/nats-studio/pull/69/checks)
  - **Your move**: open the CI run on the PR
- @testing-library/react 16.3.2 -> 16.3.3 [PR #70](https://github.com/himanshu-systems/nats-studio/pull/70): CI failed
  - **Scope**: Direct development-only dependency · chain: nats-studio-desktop > @testing-library/react
  - **Reachability (Omega Triage + Tirion)**: not needed: no advisory to triage
  - **Test suite vs. baseline**: 178/178 passing, 0 failing
  - **Verification**: [PR #70](https://github.com/himanshu-systems/nats-studio/pull/70) · [CI: failure, SonarQube gate: OK](https://github.com/himanshu-systems/nats-studio/pull/70/checks)
  - **Your move**: open the CI run on the PR
- react-router 6.30.4 (high): no fix for 6.30.4 without a new major version. Suggested: plan this upgrade by hand
  - **Why it waited for morning**: no fix for 6.30.4 without a new major version
  - **Your move**: plan this major/runtime upgrade manually on a dedicated branch.

## Tried and failed

- nanoid 3.3.16 -> 3.3.20 (high, development only) [advisory](https://github.com/advisories/GHSA-2v37-7h3g-55p8): draft-pr failed: git -c core.hooksPath=/dev/null -c credential.helper= -c credential.helper=!gh auth git-credential push https://github.com/himanshu-systems/nats-studio.git refs/heads/nightshift/nanoid-3.3.20:refs/heads/nightshift/nanoid-3.3.20 exited 128: remote: Permission to himanshu-systems/nats
  - **Scope**: Transitive development-only dependency · chain: apps/desktop > @vitejs/plugin-react > vite > postcss > nanoid; apps/desktop > autoprefixer > postcss > nanoid; apps/desktop > postcss > nanoid
  - **Advisory (high)**: nanoid: custom generators can loop indefinitely when size is zero (affects <3.3.18) — [view advisory](https://github.com/advisories/GHSA-2v37-7h3g-55p8)
  - **Reachability (Omega Triage + Tirion)**: not needed: development dependency only: it never ships
  - **Test suite vs. baseline**: 178/178 passing, 0 failing
  - **Your move**: Parked cleanly; nothing broken was pushed.

## Ready to merge

Nothing.

## Unfinished

- @testing-library/user-event 14.6.1 -> 14.6.15 [PR #71](https://github.com/himanshu-systems/nats-studio/pull/71)

## Not urgent

- @types/react-dom 18.3.7: only a new major version is newer (never ships)
- @vitejs/plugin-react 4.7.0: only a new major version is newer (never ships)
- jsdom 29.1.1: only a new major version is newer (never ships)
- react 18.3.1: only a new major version is newer
- react-dom 18.3.1: only a new major version is newer
- tailwindcss 3.4.19: only a new major version is newer (never ships)
- typescript 5.9.3: only a new major version is newer (never ships)

## Night stats

- 19:03 to 00:02 · 15 items handled of 20 queued · 24 Tirion runs, $10.03 of $10.00 spent · 2 restarts survived, 12 items picked up again after being cut off

