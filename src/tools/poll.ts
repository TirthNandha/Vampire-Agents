export interface PollOptions {
  timeoutMs: number;
  intervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/** Asks until there is an answer or time runs out, which returns undefined. */
export async function poll<T>(check: () => Promise<T | undefined>, options: PollOptions): Promise<T | undefined> {
  const {
    timeoutMs,
    intervalMs = 15_000,
    sleep = (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
    now = Date.now
  } = options;
  const deadline = now() + timeoutMs;
  for (;;) {
    const answer = await check();
    if (answer !== undefined) return answer;
    if (now() >= deadline) return undefined;
    await sleep(intervalMs);
  }
}
