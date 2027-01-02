import { describe, expect, it } from "vitest";
import { listLibraryNames } from "../src/checker/libraries";

describe("listLibraryNames", () => {
  it("should name a library imported through a subpath", () => {
    // ACT, ASSERT
    expect(listLibraryNames('import { z } from "zod/v4";')).toEqual(["zod"]);
  });

  it("should read the imports from the code, not from a comment", () => {
    // ACT, ASSERT
    expect(listLibraryNames('// import { sql } from "kysely";\nsql`SELECT 1`;')).toEqual([]);
  });
});
