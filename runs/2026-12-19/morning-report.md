# Shift handover 2026-12-19

**1 PR ready, 3 need your decision, 0 parked. Nothing was merged without you.**

## Ready to merge

- qs 6.7.0 -> 6.17.2 (high, ships) [advisory](https://github.com/advisories/GHSA-hrpp-h998-j3pp) [PR #6](https://github.com/TirthNandha/express-nightshift/pull/6); reachability: reachable: Untrusted HTTP query strings and URL-encoded request bodies are passed directly to qs.parse with allowPrototypes: true and parseArrays: true, making the qs.parse advisories reachable.; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/6/checks)

## Needs you

- express.json() error wording 4 failing tests -> passing [PR #3](https://github.com/TirthNandha/express-nightshift/pull/3): it changes what existing tests expect, so a person must approve it. Suggested: read the changed test lines in the PR comment, then merge or close; tests: 1150/1150 passing, 0 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/3/checks)
- body-parser 1.19.0 -> 1.20.9 (high, ships) [advisory](https://github.com/advisories/GHSA-qwcr-r2fm-qrc7) [PR #2](https://github.com/TirthNandha/express-nightshift/pull/2): it changes what existing tests expect, so a person must approve it. Suggested: read the changed test lines in the PR comment, then merge or close; tests: 1152/1156 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/2/checks)
- serve-static 1.14.1 -> 1.16.3 (low, ships) [advisory](https://github.com/advisories/GHSA-cm22-4g7w-348p) [PR #5](https://github.com/TirthNandha/express-nightshift/pull/5): it changes what existing tests expect, so a person must approve it. Suggested: read the changed test lines in the PR comment, then merge or close; tests: 1146/1150 passing, 4 failing; [CI passed and gate OK](https://github.com/TirthNandha/express-nightshift/pull/5/checks)
- cookie 0.3.1 (low): no fix for 0.4.0, 0.3.1 without a new major version. Suggested: plan this upgrade by hand
- send 0.17.1 (low): no fix for 0.17.1 without a new major version. Suggested: plan this upgrade by hand

## Tried and failed

Nothing.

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

- From 2026-12-19T18:25:43+05:30 to 2026-12-19T18:34:17+05:30
- 4 items handled of 4 queued
- 12 Tirion runs, $3.04 of $10.00 spent
- 0 restarts survived, 1 item run again after one

