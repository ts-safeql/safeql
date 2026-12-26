import dedent from "dedent";
import { describe, expect, it } from "vitest";
import { PluginPlaceholderScanner } from "./source-ts";

const toNumbered = (position: number) => `$${position + 1}`;

describe("PluginPlaceholderScanner", () => {
  it("should leave quoted literals and comments untouched", () => {
    // ARRANGE
    const fragment = dedent`
      '$N' || $N /* $N */ -- $N
      "$N" || $N
    `;

    // ACT
    const replaced = new PluginPlaceholderScanner(fragment).replace(toNumbered);

    // ASSERT
    expect(replaced).toBe(dedent`
      '$N' || $1 /* $N */ -- $N
      "$N" || $2
    `);
  });

  it("should leave dollar-quoted bodies untouched", () => {
    // ARRANGE
    const fragment = "$$$N$$ || $N || $tag$$N$tag$";

    // ACT
    const replaced = new PluginPlaceholderScanner(fragment).replace(toNumbered);

    // ASSERT
    expect(replaced).toBe("$$$N$$ || $1 || $tag$$N$tag$");
  });

  it("should not rewrite placeholder-like identifiers", () => {
    // ARRANGE
    const fragment = "$Nfoo || $N";

    // ACT
    const replaced = new PluginPlaceholderScanner(fragment).replace(toNumbered);

    // ASSERT
    expect(replaced).toBe("$Nfoo || $1");
  });
});
