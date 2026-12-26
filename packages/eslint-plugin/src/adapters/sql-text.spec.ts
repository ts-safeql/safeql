import dedent from "dedent";
import { describe, expect, it } from "vitest";
import { SqlTextScanner } from "./sql-text";

const toNumbered = (position: number) => `$${position + 1}`;

describe("SqlTextScanner", () => {
  it("should leave quoted literals and comments untouched", () => {
    // ARRANGE
    const fragment = dedent`
      '$N' || $N /* $N */ -- $N
      "$N" || $N
    `;

    // ACT
    const replaced = new SqlTextScanner(fragment).replacePlaceholders(toNumbered);

    // ASSERT
    expect(replaced).toBe(dedent`
      '$N' || $1 /* $N */ -- $N
      "$N" || $2
    `);
  });

  it("should leave a comment inside a comment untouched", () => {
    // ARRANGE
    const fragment = "/* a /* b */ $N */ $N";

    // ACT
    const replaced = new SqlTextScanner(fragment).replacePlaceholders(toNumbered);

    // ASSERT
    expect(replaced).toBe("/* a /* b */ $N */ $1");
  });

  it("should leave dollar-quoted bodies untouched", () => {
    // ARRANGE
    const fragment = "$$$N$$ || $N || $tag$$N$tag$";

    // ACT
    const replaced = new SqlTextScanner(fragment).replacePlaceholders(toNumbered);

    // ASSERT
    expect(replaced).toBe("$$$N$$ || $1 || $tag$$N$tag$");
  });

  it("should not rewrite placeholder-like identifiers", () => {
    // ARRANGE
    const fragment = "$Nfoo || $N";

    // ACT
    const replaced = new SqlTextScanner(fragment).replacePlaceholders(toNumbered);

    // ASSERT
    expect(replaced).toBe("$Nfoo || $1");
  });
});
