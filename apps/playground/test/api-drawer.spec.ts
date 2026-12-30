import { describe, expect, it } from "vitest";
import { type CurlToken, curlTokens } from "../src/api-drawer";

const text = (tokens: CurlToken[]) => tokens.map((token) => token.text).join("");

describe("curlTokens", () => {
  it("should post the schema and the code to the check endpoint", () => {
    // ARRANGE
    const files = { schema: "CREATE TABLE person (id int)", code: "sql`SELECT id FROM person`" };

    // ACT
    const tokens = curlTokens(files, "https://play.safeql.dev");

    // ASSERT
    expect(text(tokens)).toBe(
      [
        "curl https://play.safeql.dev/check \\",
        "  --data-urlencode 'schema=CREATE TABLE person (id int)' \\",
        "  --data-urlencode 'code=sql`SELECT id FROM person`'",
      ].join("\n"),
    );
    expect(tokens[0]).toEqual({ text: "curl", kind: "command" });
  });

  it("should keep a single quote in the code from ending the shell string", () => {
    // ACT
    const tokens = curlTokens({ schema: "", code: "sql`SELECT 'a'`" }, "https://play.safeql.dev");

    // ASSERT
    expect(text(tokens)).toContain("--data-urlencode 'code=sql`SELECT '\\''a'\\''`'");
  });
});
