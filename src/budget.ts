import {
  createSpendBudgetLedger,
  createSpendBudgetedModelProvider,
  type ModelProvider,
  type OmegaSpendBudgetPolicy
} from "@future-agi/omega-core";
import { existsSync, readFileSync } from "node:fs";
import type { NightshiftConfig } from "./config.js";
import { writeJsonAtomic } from "./state/atomic.js";

export interface SpendEntry {
  at: string;
  itemId: string;
  source: "tirion" | "agent";
  usd: number;
  /** The run reported no cost, so this is the most it could still have been charged. */
  assumed?: true;
}

export class BudgetExhaustedError extends Error {
  override name = "BudgetExhaustedError";
}

export interface Budget {
  /** The night's cap. */
  readonly capUsd: number;
  tirionRuns(): number;
  nightUsd(): number;
  itemUsd(itemId: string): number;
  /** What this item may still spend: the smaller of what the item and the night have left. */
  remainingUsd(itemId: string): number;
  /** False once the night cap is reached: start no new items. */
  canStartItem(): boolean;
  /** Adds one Tirion run. A run with no reported cost is charged everything the item had left. */
  recordTirion(itemId: string, costUsd: number | undefined): void;
  /** Runs agent model calls under a hard cap of what the item has left, then records the spend. */
  spendOnAgent<T>(
    itemId: string,
    agent: { model: ModelProvider; priceTable: NonNullable<OmegaSpendBudgetPolicy["priceTable"]> },
    work: (model: ModelProvider) => Promise<T>
  ): Promise<T>;
}

function load(file: string): SpendEntry[] {
  if (!existsSync(file)) return [];
  // A damaged ledger must stop the night: starting again from zero could overspend
  const entries = (JSON.parse(readFileSync(file, "utf8")) as { entries?: unknown }).entries;
  if (!Array.isArray(entries) || !entries.every((entry) => Number.isFinite((entry as SpendEntry).usd))) {
    throw new Error(`${file} is not a spend ledger`);
  }
  return entries as SpendEntry[];
}

/** The night's spend, saved after every change so a restart does not forget it. */
export function openBudget(options: {
  file: string;
  caps: NightshiftConfig["budgets"];
  now?: () => Date;
}): Budget {
  const { file, caps, now = () => new Date() } = options;
  const entries = load(file);
  const total = (list: readonly SpendEntry[]) => list.reduce((sum, entry) => sum + entry.usd, 0);
  const nightUsd = () => total(entries);
  const itemUsd = (itemId: string) => total(entries.filter((entry) => entry.itemId === itemId));
  const remainingUsd = (itemId: string) =>
    Math.max(0, Math.min(caps.maxItemUsd - itemUsd(itemId), caps.maxNightUsd - nightUsd()));

  const add = (entry: Omit<SpendEntry, "at">) => {
    entries.push({ at: now().toISOString(), ...entry });
    writeJsonAtomic(file, { entries });
  };

  return {
    capUsd: caps.maxNightUsd,
    tirionRuns: () => entries.filter((entry) => entry.source === "tirion").length,
    nightUsd,
    itemUsd,
    remainingUsd,
    canStartItem: () => nightUsd() < caps.maxNightUsd,

    recordTirion(itemId, costUsd) {
      const known = costUsd !== undefined && Number.isFinite(costUsd) && costUsd >= 0;
      add(
        known
          ? { itemId, source: "tirion", usd: costUsd }
          : { itemId, source: "tirion", usd: remainingUsd(itemId), assumed: true }
      );
    },

    async spendOnAgent(itemId, { model, priceTable }, work) {
      const maxRunUsd = remainingUsd(itemId);
      if (maxRunUsd <= 0) {
        throw new BudgetExhaustedError(`no budget left for ${itemId}`);
      }
      const ledger = createSpendBudgetLedger({ id: `nightshift-${itemId}`, policy: { maxRunUsd, priceTable } });
      try {
        return await work(createSpendBudgetedModelProvider(model, ledger));
      } finally {
        const { usd } = ledger.snapshot();
        if (usd > 0) add({ itemId, source: "agent", usd });
      }
    }
  };
}
