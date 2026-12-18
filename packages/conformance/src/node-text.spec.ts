import { describe, expect, it } from "vitest";
import { parseNodeText } from "./node-text.ts";

describe("parseNodeText", () => {
  it("should read fields, lists, number sets, datums and escaped words", () => {
    // ARRANGE
    const text =
      '{VAR :varno 1 :varnullingrels (b 3) :names ("a\\ b" "") :name with\\ space :value 4 [ 1 0 0 0 ] :missing <>}';

    // ACT
    const tree = parseNodeText(text);

    // ASSERT
    expect(tree).toEqual({
      tag: "VAR",
      fields: new Map<string, unknown>([
        ["", null],
        ["varno", 1],
        ["varnullingrels", [3]],
        ["names", ["a b", ""]],
        ["name", "with space"],
        ["value", [4, "1 0 0 0"]],
        ["missing", null],
      ]),
    });
  });

  it("should read a field whose text is a bracket", () => {
    // ARRANGE
    const text = "{TARGETENTRY :resno 1 :resname [ :resorigtbl 0}";

    // ACT
    const tree = parseNodeText(text);

    // ASSERT
    expect(tree).toEqual({
      tag: "TARGETENTRY",
      fields: new Map<string, unknown>([
        ["", null],
        ["resno", 1],
        ["resname", "["],
        ["resorigtbl", 0],
      ]),
    });
  });

  it("should keep a value written before the first field, as A_CONST writes NULL", () => {
    // ARRANGE
    const text = "({A_CONST NULL :location 19})";

    // ACT
    const tree = parseNodeText(text);

    // ASSERT
    expect(tree).toEqual([
      {
        tag: "A_CONST",
        fields: new Map<string, unknown>([
          ["", "NULL"],
          ["location", 19],
        ]),
      },
    ]);
  });
});
