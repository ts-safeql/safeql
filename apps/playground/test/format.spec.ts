import { describe, expect, it } from "vitest";
import { formatCode } from "../src/format";

describe("formatCode", () => {
  it("should format the TypeScript and keep the cursor and the SQL in place", async () => {
    // ARRANGE
    const code = "const   id=1\nsql`SELECT   id FROM person`";

    // ACT
    const { text, cursor } = await formatCode(code, code.indexOf("FROM"));

    // ASSERT
    expect(text).toBe("const id = 1;\nsql`SELECT   id FROM person`;\n");
    expect(cursor).toBe(text.indexOf("FROM"));
  });

  it("should keep code that has a syntax error as it is", async () => {
    expect(await formatCode("const = ;", 3)).toEqual({ text: "const = ;", cursor: 3 });
  });
});
