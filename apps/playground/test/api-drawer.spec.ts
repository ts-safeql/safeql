import { describe, expect, it } from "vitest";
import { buildCurl } from "../src/api-drawer";

describe("buildCurl", () => {
  it("should post the schema and the code to the check endpoint", () => {
    // ARRANGE
    const files = { schema: "CREATE TABLE person (id int)", code: "sql`SELECT id FROM person`" };

    // ACT
    const curl = buildCurl(files, "https://play.safeql.dev", false);

    // ASSERT
    expect(curl).toBe(
      [
        "curl https://play.safeql.dev/check \\",
        "  --data-urlencode 'schema=CREATE TABLE person (id int)' \\",
        "  --data-urlencode 'code=sql`SELECT id FROM person`'",
      ].join("\n"),
    );
  });

  it("should ask for JSON with a header", () => {
    // ACT
    const curl = buildCurl({ schema: "", code: "" }, "https://play.safeql.dev", true);

    // ASSERT
    expect(curl).toContain("curl https://play.safeql.dev/check \\\n  -H 'Accept: application/json' \\");
  });

  it("should keep a single quote in the code from ending the shell string", () => {
    // ACT
    const curl = buildCurl({ schema: "", code: "sql`SELECT 'a'`" }, "https://play.safeql.dev", false);

    // ASSERT
    expect(curl).toContain("--data-urlencode 'code=sql`SELECT '\\''a'\\''`'");
  });
});
