# Tirion headless spike (PLAN.md Step 2, task T3.1)

Run on 19 Dec 2026 with Tirion 0.5.0.983 and a paid Gemini key.

## Verified

- A one-line headless run in `--mode ask` on `gemini-4-neon` exited 0 with outcome `completed`.
- It used 10,910 input and 33 output tokens. Tirion estimated the cost at $0.033.
- `result-json` fields: `schema_version`, `session_id`, `outcome`, `exit_code`, `exit_classification`, `turn_ids`, `final_text`, `stop_reason`, `tools`, `permissions`, `usage`, `provider`, `configured_model`, `effective_model`, `model_steps`, `sandbox_degraded`, `approval_bypass`.
- Cost is in `usage.session.estimated_usd_micros`.
- `--build-provider-profile google` exits 1 when the settings have no `[provider_profiles.google]`. The error says `TIRION_BUILD_PROVIDER_PROFILE=google` selects the built-in profile for one launch.

## The two by-hand runs

Both ran on a throwaway clone of the target with `--prompt-permission-mode fail-on-ask` and `--shell-sandbox required`. Both exited 0, asked for no approval and were not sandbox-degraded.

| Run | Flags | Steps | Tool calls | Estimated cost |
| --- | --- | --- | --- | --- |
| Explain the 4 JSON failures | `--mode ask` | 5 | 9 | $0.114 |
| Fix them with `tasks/fix-json-wording.md` | `--mode build --access workspace` | 6 | 8 | $0.175 |

The fix changed 4 lines in `test/express.json.js`: the input used to build each expected message. Each assertion still compares as before, and no test was removed or skipped. A rerun of the whole suite gave 1150 passing, 0 failing.

## Through the Omega runner (Step 2 done)

`src/tools/tirion.ts` started the real Tirion on a fresh copy of the target, with `config/tirion-settings.toml` naming `GEMINI_API_KEY`. It exited 0 with outcome `completed`, no refused approvals, and an estimated cost of $0.170. It made the same 4-line change, and the whole suite passed afterwards.

The first try failed: setting `TIRION_BUILD_PROVIDER_PROFILE=google` and the key is not enough, because a settings file must name the variable that holds the key.

## Not verified yet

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
