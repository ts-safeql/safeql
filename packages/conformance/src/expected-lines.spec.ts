import dedent from "dedent";
import { describe, expect, it } from "vitest";
import { ExpectedLineResolver } from "./expected-lines.ts";
import { parseGroup } from "./group-file.ts";

describe("ExpectedLineResolver", () => {
  it.each([
    { major: 16, line: "{ n: number }" },
    { major: 17, line: "{ n: number }" },
    { major: 18, line: "{ n: number | null }" },
    { major: 19, line: "{ n: number | null }" },
    { major: 20, line: "{ n: null }" },
  ])("should expect $line on PostgreSQL $major", ({ major, line }) => {
    // ARRANGE
    const text = dedent`
      --# when a
      --# then b
      select 1
      --> { n: number }
      --> [pg17] { n: string }
      --> [pg18] { n: number | null }
      --> [pg20] { n: null }
    `;

    const [entry] = parseGroup("safeql/area/base", `${text}\n`).cases;

    // ACT
    const lines = new ExpectedLineResolver(major).resolveExpected(entry);

    // ASSERT
    expect(lines).toEqual([line]);
  });

  it.each([
    { major: 16, reason: null },
    { major: 17, reason: "not run: needs data" },
    { major: 19, reason: "not run: needs data" },
  ])("should keep an older version's line to that version, on $major", ({ major, reason }) => {
    // ARRANGE
    const text = dedent`
      --# when a
      --# then b
      select 1
      --> { n: number }
      --~ not run: needs data
      --~ [pg16] runs
    `;

    const [entry] = parseGroup("safeql/area/base", `${text}\n`).cases;

    // ACT
    const unchecked = new ExpectedLineResolver(major).resolveUnchecked(entry);

    // ASSERT
    expect(unchecked).toBe(reason);
  });
});
