# Submission

## Checklist (closes Wed 23 Dec, 11:59 PM IST)

- [ ] Every team member registered on WeMakeDevs
- [ ] Six-hour unattended run done; `runs/` committed and its log linked in the README
- [ ] Demo video recorded ([script](DEMO_SCRIPT.md)) and linked
- [ ] README "AI tools used" checked: add any other AI tool you used
- [ ] SonarQube Cloud gate green on `main`: <https://sonarcloud.io/summary/overall?id=TirthNandha_Vampires-Agents>
- [ ] Feedback form (draft below)
- [ ] Project page on WeMakeDevs
- [ ] X and LinkedIn posts live (drafts below)
- [ ] No pushes to `main` after submitting

## Feedback form draft

**Tirion, what broke or was hard** (from the [friction log](../notes/friction.md)):

- It asked questions in chat until told to use a form; the form should be the default, with the suggested choice first.
- It used many more tokens than other coding agents for the same work.
- The desktop app has no code view, so a second IDE is needed.
- A headless run needs a settings file that names the key's variable; exporting the key and picking the provider is not enough.
- A Tirion session's sandbox cannot start another Tirion, so testing an agent that calls it needs an approval each time.
- On Linux, a `~/.swiftpm/cache` symlink made every sandboxed shell fail ("Can't bind mount"), while `tirion doctor` reported the sandbox as ok. A headless run then fails on `fail-on-ask`. Giving Tirion its own `HOME` worked around it.
- Tirion refuses a home folder below any folder other accounts can write to. Ubuntu's default umask makes such folders, and the error only shows when a run starts.

**Omega, what broke or was missing:**

- No Gemini provider for an AI Studio key; we used the OpenAI-compatible endpoint with our own prices.
- Stores encrypt with a key in `~/.omega`, which fails quietly in a sandbox without `OMEGA_HOME`.
- A durable run takes an agent, so running a plain function needs a stand-in model.
- A tool cut off by a crash is refused as "indeterminate" unless the journal is off.
- Every workflow run warns `OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT`, even when rerunning a step is safe by design.
- The durable-run APIs that fit an item queue best are not in any cookbook recipe, so we used our own state files instead.

**What worked well:** checkpoint and resume, the subagent supervisor, the spend budget, and Tirion's `result-json` with its cost estimate.

## Social posts

**X** (tag @SonarSource @FutureAGI_ @WeMakeDevs):

> I left a crew of agents upgrading an old Express fork overnight. They rank the real risks, fix what breaks with Tirion, and only mark a PR ready when SonarQube agrees. I pulled the plug and they carried on. Built for #NightShift @SonarSource @FutureAGI_ @WeMakeDevs https://github.com/TirthNandha/Vampires-Agents

**LinkedIn** (tag Sonar, Future AGI and WeMakeDevs):

> For the WeMakeDevs Night Shift hackathon I built an "upgrade and security night shift": Omega agents that work through vulnerable npm packages while I sleep. Tirion fixes the breakage, SonarQube Cloud gates every pull request, nothing gets merged without a person, and a morning report says what happened, failures included. https://github.com/TirthNandha/Vampires-Agents

Attach a screenshot of a morning report and a short clip of the restart.
