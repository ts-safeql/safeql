import dedent from "dedent";
import { describe, expect, it } from "vitest";
import { ExpectedLineResolver } from "./expected-lines.ts";
import { parseGroup } from "./group-file.ts";

describe("ExpectedLineResolver", () => {
  it.each([
    { major: 16, line: "{ n: number }" },
    { major: 17, line: "{ n: number }" },
    { major: 18, line: "{ n: number | null }" },
  ])("should expect $line on PostgreSQL $major", ({ major, line }) => {
    // ARRANGE
    const text = dedent`
      --# when a
      --# then b
      select 1
      --> { n: number }
      --> [pg17] { n: string }
      --> [pg18] { n: number | null }
    `;

    const [entry] = parseGroup("safeql/area/base", `${text}\n`).cases;

    // ACT
    const lines = new ExpectedLineResolver(major).resolveExpected(entry);

    // ASSERT
    expect(lines).toEqual([line]);
  });
});
