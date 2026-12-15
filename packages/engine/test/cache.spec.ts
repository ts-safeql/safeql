import { describe, expect, it } from "vitest";
import { ResultCache, type UnitOutcome } from "../src/index";

describe("result cache", () => {
  it("should hold 5,000 entries", () => {
    // ARRANGE
    const cache = new ResultCache();

    // ACT
    for (let index = 0; index <= 5000; index++) {
      cache.set(buildKey(`SELECT ${index}`, "fp1"), buildOutcome(String(index)));
    }

    // ASSERT
    expect(cache.get(buildKey("SELECT 0", "fp1"))).toBeUndefined();
    expect(cache.get(buildKey("SELECT 1", "fp1"))).toEqual(buildOutcome("1"));
    expect(cache.get(buildKey("SELECT 5000", "fp1"))).toEqual(buildOutcome("5000"));
  });

  it("should evict the least recently read entry first", () => {
    // ARRANGE
    const cache = new ResultCache();

    for (let index = 0; index < 5000; index++) {
      cache.set(buildKey(`SELECT ${index}`, "fp1"), buildOutcome(String(index)));
    }

    // ACT
    cache.get(buildKey("SELECT 0", "fp1"));
    cache.set(buildKey("SELECT 5000", "fp1"), buildOutcome("5000"));

    // ASSERT
    expect(cache.get(buildKey("SELECT 0", "fp1"))).toEqual(buildOutcome("0"));
    expect(cache.get(buildKey("SELECT 1", "fp1"))).toBeUndefined();
    expect(cache.get(buildKey("SELECT 2", "fp1"))).toEqual(buildOutcome("2"));
  });
});

function buildKey(sql: string, fingerprint: string) {
  return {
    fingerprint,
    optionsHash: "options",
    sql,
    paramsHash: "params",
  };
}

function buildOutcome(id: string): UnitOutcome {
  return { id, kind: "diagnostics", diagnostics: [] };
}
