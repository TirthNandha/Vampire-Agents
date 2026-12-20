# Shift handover 2026-12-20

_They patched 14 while you slept and saved you 7 of the juicy decisions. You're welcome._

**14 PRs ready, 7 need your decision, 4 parked. Nothing was merged without you.**

**14** ready for you · **7** need your decision · **4** parked · **26** advisories in ready PRs · **$2.08** of $10.00 spent

> In a night where 29 upgrades couldn't make it to sunrise and finalhandler broke itself on arrival, 7 calls—including 3 production threats—are waiting on your desk. Four pull requests remain parked while 14 somehow cleared the gate, carrying 26 advisories into your morning inbox. Nothing gets resolved without your signature, so grab a coffee and start judging.

## Tonight's cast

- **The Scout** (a noir detective): "52 suspects walked into my office tonight. 29 could not be upgraded safely before sunrise, so I let them walk."
- **Triage** (a mob consigliere): "3 could really hurt you in production. 11 only work in development, so I made them an offer they could refuse. 2 were above my pay grade; they are waiting on your desk."
- **The Tester** (a cyborg from the future): "I ran the whole suite after every upgrade. 1 came back broken. I said I'd be back, and I came back with Tirion."
- **Tirion, the Fixer** (the cleaner who solves problems): "I solve problems. Fixed 1 of 1. Everything I touched is waiting for your review, not merged."
- **The Gatekeeper** (a wizard on a bridge): "19 pull requests came to my bridge. 14 crossed with CI and SonarQube on their side."
- **The Accountant** (a sports agent): "Show me the money? $2.08 of $10.00 went on models; the other $7.92 is still yours."

## Awards of the night

- **Best Picture**: handlebars 4.0.14 -> 4.7.10, a critical advisory now one merge away from history. [PR #7](https://github.com/TirthNandha/express-nightshift/pull/7)
- **Best Comeback**: finalhandler, broken by its own upgrade and put back together by Tirion in 1 attempt. [PR #21](https://github.com/TirthNandha/express-nightshift/pull/21)
- **Biggest Glow-Up**: morgan jumped 3 minor versions in one night and still fits in its old major. [PR #10](https://github.com/TirthNandha/express-nightshift/pull/10)
- **Most Dramatic Exit**: mkdirp, who stormed off set: a fresh install already gets the fixed version, so there is nothing to change.
- **Lifetime Achievement**: the SonarQube quality gate, which judged 19 pull requests and found nothing to complain about. Suspicious, honestly.

## Ready to merge

- handlebars 4.0.14 -> 4.7.10 (critical, development only) [advisory](https://github.com/advisories/GHSA-q2c6-c6pm-g3gh) [PR #7](https://github.com/TirthNandha/express-nightshift/pull/7); reachability: not needed: development dependency only: it never ships; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/7/checks)
- connect-redis 3.4.1 -> 3.4.2 (high, development only) [PR #8](https://github.com/TirthNandha/express-nightshift/pull/8); reachability: not needed: development dependency only: it never ships; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/8/checks)
- multiparty 4.2.1 -> 4.3.1 (high, development only) [advisory](https://github.com/advisories/GHSA-65x3-rw7q-gx94) [PR #9](https://github.com/TirthNandha/express-nightshift/pull/9); reachability: not needed: development dependency only: it never ships; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/9/checks)
- morgan 1.9.1 -> 1.12.1 (moderate, development only) [advisory](https://github.com/advisories/GHSA-4vj7-5mj6-jm8m) [PR #10](https://github.com/TirthNandha/express-nightshift/pull/10); reachability: not needed: development dependency only: it never ships; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/10/checks)
- cookie-session 1.3.3 -> 1.4.0 (low, development only) [PR #11](https://github.com/TirthNandha/express-nightshift/pull/11); reachability: not needed: development dependency only: it never ships; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/11/checks)
- diff 3.5.0 -> 3.5.1 (low, development only) [advisory](https://github.com/advisories/GHSA-73rr-hh4g-fpgx) [PR #12](https://github.com/TirthNandha/express-nightshift/pull/12); reachability: not needed: development dependency only: it never ships; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/12/checks)
- express-session 1.16.1 -> 1.19.0 (low, development only) [PR #13](https://github.com/TirthNandha/express-nightshift/pull/13); reachability: not needed: development dependency only: it never ships; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/13/checks)
- content-disposition 0.5.3 -> 0.5.4 [PR #14](https://github.com/TirthNandha/express-nightshift/pull/14); reachability: not needed: no advisory to triage; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/14/checks)
- merge-descriptors 1.0.1 -> 1.0.3 [PR #15](https://github.com/TirthNandha/express-nightshift/pull/15); reachability: not needed: no advisory to triage; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/15/checks)
- on-finished 2.3.0 -> 2.4.2 [PR #16](https://github.com/TirthNandha/express-nightshift/pull/16); reachability: not needed: no advisory to triage; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/16/checks)
- range-parser 1.2.1 -> 1.3.0 [PR #17](https://github.com/TirthNandha/express-nightshift/pull/17); reachability: not needed: no advisory to triage; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/17/checks)
- safe-buffer 5.1.2 -> 5.2.1 [PR #18](https://github.com/TirthNandha/express-nightshift/pull/18); reachability: not needed: no advisory to triage; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/18/checks)
- setprototypeof 1.1.1 -> 1.2.0 [PR #19](https://github.com/TirthNandha/express-nightshift/pull/19); reachability: not needed: no advisory to triage; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/19/checks)
- supertest 3.3.0 -> 3.4.2 [PR #20](https://github.com/TirthNandha/express-nightshift/pull/20); reachability: not needed: no advisory to triage; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/20/checks)

## Needs you

- express.json() error wording 4 failing tests -> passing [PR #3](https://github.com/TirthNandha/express-nightshift/pull/3): it changes what existing tests expect, so a person must approve it. Suggested: read the changed test lines in the PR comment, then merge or close; tests: 1150/1150 passing, 0 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/3/checks)
- body-parser 1.19.0 -> 1.20.9 (high, ships) [advisory](https://github.com/advisories/GHSA-qwcr-r2fm-qrc7) [PR #2](https://github.com/TirthNandha/express-nightshift/pull/2): it changes what existing tests expect, so a person must approve it. Suggested: read the changed test lines in the PR comment, then merge or close; tests: 1152/1156 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/2/checks)
- qs 6.7.0 -> 6.17.2 (high, ships) [advisory](https://github.com/advisories/GHSA-hrpp-h998-j3pp) [PR #6](https://github.com/TirthNandha/express-nightshift/pull/6): it adds a new source file, lib/middleware/urlencoded.js, so a person must review the code. Suggested: review the new code, or close the PR and upgrade by hand; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/6/checks)
- serve-static 1.14.1 -> 1.16.3 (low, ships) [advisory](https://github.com/advisories/GHSA-cm22-4g7w-348p) [PR #5](https://github.com/TirthNandha/express-nightshift/pull/5): it changes what existing tests expect, so a person must approve it. Suggested: read the changed test lines in the PR comment, then merge or close; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/5/checks)
- finalhandler 1.1.2 -> 1.3.2 [PR #21](https://github.com/TirthNandha/express-nightshift/pull/21): it adds 88 lines of library code, so a person must review the code. Suggested: review the new code, or close the PR and upgrade by hand; tests: 1149/1153 passing, 4 failing; Tirion fixed the break in 1 attempt; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/21/checks)
- cookie 0.3.1 (low): no fix for 0.4.0, 0.3.1 without a new major version; Triage: RISKY: cookie 0.3.1 cannot be upgraded overnight without a new major version.. Suggested: plan this upgrade by hand
- send 0.17.1 (low): no fix for 0.17.1 without a new major version; Triage: send 0.17.1 cannot be upgraded overnight: no fix for 0.17.1 without a new major version.. Suggested: plan this upgrade by hand

## Tried and failed

- mkdirp 0.5.1 -> 0.5.6 (critical, development only): a fresh install already gets the fixed version, so there is nothing to change
- minimatch 3.0.4 -> 3.1.5 (high, development only) [advisory](https://github.com/advisories/GHSA-f8q6-p94x-37v3): still vulnerable after an override: 3.0.4
- rimraf 2.6.3 -> 2.7.1 (moderate, development only): npm did not install rimraf 2.7.1
- on-headers 1.0.2 -> 1.1.0 (low, development only) [advisory](https://github.com/advisories/GHSA-76c9-3jph-rj3q): still vulnerable after an override: 1.0.2, 1.0.2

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

## Night stats

- From 2026-12-20T14:54:16+05:30 to 2026-12-20T15:10:15+05:30
- 23 items handled of 23 queued
- 10 Tirion runs, $2.08 of $10.00 spent
- 0 restarts survived, 0 items picked up again after being cut off

