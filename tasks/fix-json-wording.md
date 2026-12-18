Four `express.json()` tests in `test/express.json.js` fail only because this Node version words JSON parse errors differently from what the tests expect.

Update the expected wording so those four tests pass. Rules:

- Change only how the expected message is built. Do not loosen any assertion: each test must still compare the whole message exactly.
- Do not delete, skip or rename a test, and do not touch library code or unrelated files.
- The new expectation must be derived from what this Node version's `JSON.parse` really throws, not copied from the failure output as a guess.

Run the tests with:

    node_modules/.bin/mocha --require test/support/env --reporter dot --check-leaks test/ test/acceptance/

All 1150 tests must pass. Finish with a short summary of what you changed and why.
