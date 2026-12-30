import { describe, expect, it } from "vitest";
import { type CurlToken, curlTokens } from "../src/api-drawer";

const text = (tokens: CurlToken[]) => tokens.map((token) => token.text).join("");

describe("curlTokens", () => {
  it("should post the schema and the code files to the check endpoint", () => {
    // ACT
    const tokens = curlTokens("https://play.safeql.dev", "text");

    // ASSERT
    expect(text(tokens)).toBe(
      [
        "curl https://play.safeql.dev/check \\",
        "  --data-urlencode schema@schema.sql \\",
        "  --data-urlencode code@query.ts",
      ].join("\n"),
    );
    expect(tokens[0]).toEqual({ text: "curl", kind: "command" });
  });

  it("should ask for a JSON response with an Accept header", () => {
    // ACT
    const tokens = curlTokens("https://play.safeql.dev", "json");

    // ASSERT
    expect(text(tokens)).toContain("--header 'Accept: application/json'");
  });
});
