# Tirion headless spike (PLAN.md Step 2, task T3.1)

Run on 19 Dec 2026 with Tirion 0.5.0.983 and a paid Gemini key.

## Verified

- A one-line headless run in `--mode ask` on `gemini-4-neon` exited 0 with outcome `completed`.
- It used 10,910 input and 33 output tokens. Tirion estimated the cost at $0.033.
- `result-json` fields: `schema_version`, `session_id`, `outcome`, `exit_code`, `exit_classification`, `turn_ids`, `final_text`, `stop_reason`, `tools`, `permissions`, `usage`, `provider`, `configured_model`, `effective_model`, `model_steps`, `sandbox_degraded`, `approval_bypass`.
- Cost is in `usage.session.estimated_usd_micros`.
- `--build-provider-profile google` exits 1 when the settings have no `[provider_profiles.google]`. The error says `TIRION_BUILD_PROVIDER_PROFILE=google` selects the built-in profile for one launch.

## Not verified yet

- The two by-hand runs (explain the 4 JSON failures, then fix them with `tasks/fix-json-wording.md`).
- Whether `--access workspace` with `fail-on-ask` lets Tirion edit and run tests without stopping.
- `TIRION_BUILD_PROVIDER_PROFILE=google` with no settings record, which `src/tools/tirion.ts` relies on.
- Exit codes 75 and 143 (taken from `tirion --help` and PLAN.md, not observed).
- A live call from the Omega agents to Gemini's OpenAI-compatible endpoint.

## Models and prices (paid tier, USD per million tokens)

| Use | Model | Input | Output |
| --- | --- | --- | --- |
| Tirion fixes | `gemini-4-neon` | 3.00 | 15.00 |
| Triage and Reporter | `gemini-4-hydrogen` | 1.50 | 7.50 |

Source: <https://ai.google.dev/gemini-api/docs/pricing>.

## Found along the way

- Omega encrypts its session file with a key in `~/.omega` (or `OMEGA_HOME`), so that folder must be writable.
