import { ConfigError, loadConfig, type Env } from "./config.js";

export interface Output {
  log(line: string): void;
  error(line: string): void;
}

/** Checks the config and returns the process exit code. The crew steps are added in later phases. */
export function run(configFile: string, env: Env, out: Output): number {
  try {
    const { target, budgets } = loadConfig(configFile, env);
    out.log(
      `config ok: target ${target.repo} (${target.baseBranch}), ` +
        `budget $${budgets.maxNightUsd} per night, $${budgets.maxItemUsd} per item`
    );
    out.log("crew steps are not built yet");
    return 0;
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    out.error(`config error: ${error.message}`);
    return 1;
  }
}
