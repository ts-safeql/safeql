import type { UnitOutcome } from "../core/types";

export type ResultCacheKey = Readonly<
  Record<"fingerprint" | "optionsHash" | "sql" | "paramsHash", string>
>;

export class ResultCache {
  private readonly entries = new Map<string, UnitOutcome>();

  get(key: ResultCacheKey): UnitOutcome | undefined {
    const id = formatKey(key);
    const outcome = this.entries.get(id);

    if (outcome !== undefined) {
      this.record(id, outcome);
    }

    return outcome;
  }

  set(key: ResultCacheKey, outcome: UnitOutcome): void {
    this.record(formatKey(key), outcome);
  }

  private record(id: string, outcome: UnitOutcome): void {
    this.entries.delete(id);
    this.entries.set(id, outcome);

    if (this.entries.size > MAX_ENTRIES) {
      const [oldest] = this.entries.keys();
      this.entries.delete(oldest);
    }
  }
}

const MAX_ENTRIES = 5000;

function formatKey(key: ResultCacheKey): string {
  const { fingerprint, optionsHash, paramsHash, sql } = key;
  return JSON.stringify([fingerprint, optionsHash, paramsHash, sql]);
}
