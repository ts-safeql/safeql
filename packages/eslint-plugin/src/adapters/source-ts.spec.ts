import dedent from "dedent";
import { describe, expect, it } from "vitest";
import { PluginPlaceholderScanner } from "./source-ts";

describe("PluginPlaceholderScanner", () => {
  it("should leave quoted literals and comments untouched", () => {
    // ARRANGE
    const fragment = dedent`
      '$N' || $N /* $N */ -- $N
      "$N" || $N
    `;

    // ACT
    const replaced = new PluginPlaceholderScanner(fragment).replace(1);

    // ASSERT
    expect(replaced).toEqual({
      text: dedent`
        '$N' || $2 /* $N */ -- $N
        "$N" || $3
      `,
      nextIndex: 3,
    });
  });

  it("should leave dollar-quoted bodies untouched", () => {
    // ARRANGE
    const fragment = "$$$N$$ || $N || $tag$$N$tag$";

    // ACT
    const replaced = new PluginPlaceholderScanner(fragment).replace(0);

    // ASSERT
    expect(replaced).toEqual({ text: "$$$N$$ || $1 || $tag$$N$tag$", nextIndex: 1 });
  });

  it("should not rewrite placeholder-like identifiers", () => {
    // ARRANGE
    const fragment = "$Nfoo || $N";

    // ACT
    const replaced = new PluginPlaceholderScanner(fragment).replace(4);

    // ASSERT
    expect(replaced).toEqual({ text: "$Nfoo || $5", nextIndex: 5 });
  });
});
