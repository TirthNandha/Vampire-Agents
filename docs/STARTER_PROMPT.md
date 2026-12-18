# Hackathon starter prompt

Source: [Night Shift hackathon page](https://www.wemakedevs.org/hackathons/nightshift), section "Set it up with one prompt", retrieved 18 Dec 2026.

## The prompt, verbatim

```text
Create a new Node.js project for an Omega agent team. Install @future-agi/omega-core, @future-agi/omega-sdk and @future-agi/omega-memory from npm (never install anything from the @omega scope). Use github.com/future-agi/omega as the reference, especially examples/cookbook/39-crash-safe-workflow and examples/cookbook/41-nightly-scheduled-agent. Build two agents that work together on [describe your chore]. Save their progress to disk so a restarted process picks up from its last saved step, and write a timestamped log of every step to a runs/ folder. Add a README with setup steps and a .env.example file. Plan first, then build, and keep the SonarQube checks passing.
```

## Our fill-in for `[describe your chore]`

> upgrading vulnerable and outdated npm dependencies in another repo overnight, with reachability triage, Tirion fixes and a SonarQube-gated draft PR per package
