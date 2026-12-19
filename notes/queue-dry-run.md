# Queue dry run (task T4.12)

19 Dec 2026, `npm run nightshift -- plan` against `express-nightshift` at `baseline`.

**24 items to attempt, 28 parked.** Decision 6 asks for a second target below about 25.

- The wording item (4 failing tests).
- Shipped advisories: `body-parser` 1.20.9, `path-to-regexp` 0.1.13, `qs` 6.17.2, `serve-static` 1.16.3.
- Development advisories: 12 packages.
- Outdated only: 8 packages.
- Parked: mostly fixes that need a new major version.

The real number may be lower: for some transitive packages a fresh install already gets the fixed version, and the item is then parked with nothing to change.
