import dedent from "dedent";
import { describe, expect, it } from "vitest";
import { type NodeText, readNodeText } from "./node-text";

describe("readNodeText", () => {
  it("should read a node with its fields, lists and null pointers", () => {
    // ARRANGE
    const detail = '{RESTARGET :name <> :indirection ("a") :val {A_CONST :location 7}}\n';

    // ACT
    const tree = readNodeText(Buffer.from(detail), "select 1");

    // ASSERT
    expect(tree).toEqual({
      type: "RESTARGET",
      fields: {
        name: null,
        indirection: [{ kind: "String", text: "a" }],
        val: { type: "A_CONST", fields: { location: { kind: "Integer", text: "7" } } },
      },
    });
  });

  it("should read each kind of token as PostgreSQL's nodeRead() does", () => {
    // ARRANGE
    const detail = '(7 2147483648 1.5 true "a" b101 x1F word)\n';

    // ACT
    const tree = readNodeText(Buffer.from(detail), "select 1");

    // ASSERT
    expect(tree).toEqual([
      { kind: "Integer", text: "7" },
      { kind: "Float", text: "2147483648" },
      { kind: "Float", text: "1.5" },
      { kind: "Boolean", text: "true" },
      { kind: "String", text: "a" },
      { kind: "BitString", text: "b101" },
      { kind: "BitString", text: "x1F" },
      { kind: "Word", text: "word" },
    ]);
  });

  it("should remove the backslashes PostgreSQL adds to tokens", () => {
    // ARRANGE
    const detail = String.raw`(\1a a\ \(b\) "a\ b" "")` + "\n";

    // ACT
    const tree = readNodeText(Buffer.from(detail), "select 1");

    // ASSERT
    expect(tree).toEqual([
      { kind: "Word", text: "1a" },
      { kind: "Word", text: "a (b)" },
      { kind: "String", text: "a b" },
      { kind: "String", text: "" },
    ]);
  });

  it("should read the words a node prints without a field name", () => {
    // ARRANGE
    const detail = '{A_EXPR IN :name ("=") :location 9}\n';

    // ACT
    const tree = readNodeText(Buffer.from(detail), "select 1 in (1)");

    // ASSERT
    expect(tree).toEqual({
      type: "A_EXPR",
      fields: {
        IN: { kind: "Word", text: "IN" },
        name: [{ kind: "String", text: "=" }],
        location: { kind: "Integer", text: "9" },
      },
    });
  });

  it("should read the numbers of an integer list", () => {
    // ARRANGE
    const detail = "(i 1 2)\n";

    // ACT
    const tree = readNodeText(Buffer.from(detail), "select 1");

    // ASSERT
    expect(tree).toEqual([
      { kind: "Integer", text: "1" },
      { kind: "Integer", text: "2" },
    ]);
  });

  it("should join the lines PostgreSQL wraps at a space", () => {
    // ARRANGE
    const detail = dedent`
      ({RAWSTMT :stmt {SELECTSTMT :distinctClause <> :intoClause <> :targetList
      ({RESTARGET :name <> :indirection <> :val {A_CONST :val 1 :location 7}
      :location 7}) :fromClause <> :whereClause <> :groupClause <> :groupDistinct
      false :havingClause <> :windowClause <> :valuesLists <> :sortClause <>
      :limitOffset <> :limitCount <> :limitOption 0 :lockingClause <> :withClause <>
      :op 0 :all false :larg <> :rarg <>} :stmt_location 0 :stmt_len 0})
    `;

    // ACT
    const tree = readNodeText(Buffer.from(`${detail}\n`), "select 1");

    // ASSERT
    const statement = readFields(readFields(readItem(tree, 0)).stmt);
    expect(statement.groupDistinct).toEqual({ kind: "Boolean", text: "false" });

    expect(Object.keys(statement)).toEqual([
      "distinctClause",
      "intoClause",
      "targetList",
      "fromClause",
      "whereClause",
      "groupClause",
      "groupDistinct",
      "havingClause",
      "windowClause",
      "valuesLists",
      "sortClause",
      "limitOffset",
      "limitCount",
      "limitOption",
      "lockingClause",
      "withClause",
      "op",
      "all",
      "larg",
      "rarg",
    ]);
  });

  it("should join a token PostgreSQL splits because it has no space", () => {
    // ARRANGE
    const detail = dedent`
      ({RESTARGET :name n :indirection <> :val {A_CONST :val
      123456789012345678901234567890123456789012345678901234567890123456789012345678
      90 :location 7} :location 7})
    `;

    // ACT
    const tree = readNodeText(Buffer.from(`${detail}\n`), "select 1234567890 as n");

    // ASSERT
    const constant = readFields(readFields(readItem(tree, 0)).val);
    expect(constant.val).toEqual({ kind: "Float", text: "1234567890".repeat(8) });
  });

  it("should join a character PostgreSQL splits across lines", () => {
    // ARRANGE
    const dump = Buffer.from(`"${"Ü".repeat(50)}"`);
    const detail = Buffer.concat([dump.subarray(0, 78), NEWLINE, dump.subarray(78), NEWLINE]);

    // ACT
    const tree = readNodeText(detail, "select 1");

    // ASSERT
    expect(tree).toEqual({ kind: "String", text: "Ü".repeat(50) });
  });

  it("should keep the newlines inside a string", () => {
    // ARRANGE
    const detail = '("\\\nbegin\\\nend")\n';

    // ACT
    const tree = readNodeText(Buffer.from(detail), "do $$\nbegin\nend$$");

    // ASSERT
    expect(tree).toEqual([{ kind: "String", text: "\nbegin\nend" }]);
  });

  it("should read a newline before a space when the statement has them in that order", () => {
    // ARRANGE
    const body = `${"x".repeat(60)}\nab cdefghijklmn`;

    // ACT
    const tree = readNodeText(Buffer.from(AMBIGUOUS_DETAIL), `do $$${body}$$`);

    // ASSERT
    expect(tree).toEqual({ kind: "String", text: body });
  });

  it("should read a space before a newline when the statement has them in that order", () => {
    // ARRANGE
    const body = `${"x".repeat(60)} ab\ncdefghijklmn`;

    // ACT
    const tree = readNodeText(Buffer.from(AMBIGUOUS_DETAIL), `do $$${body}$$`);

    // ASSERT
    expect(tree).toEqual({ kind: "String", text: body });
  });

  it("should reject text PostgreSQL would not print", () => {
    // ARRANGE
    const details = ["{A_CONST :val 1\n", `${"x".repeat(100)}\n`, "(1))\n"];

    // ACT
    const errors = details.map((detail) => readError(Buffer.from(detail)));

    // ASSERT
    expect(errors).toEqual([
      "the node text ends too early",
      "the node text cannot be unwrapped into what PostgreSQL printed",
      "unexpected ) after the node text",
    ]);
  });
});

const NEWLINE = Buffer.from("\n");
const AMBIGUOUS_DETAIL = `"${"x".repeat(60)}\\\nab\\\ncdefghijklmn"\n`;

function readItem(text: NodeText, index: number): NodeText {
  if (!Array.isArray(text)) {
    throw new Error("expected a list");
  }

  return text[index];
}

function readFields(text: NodeText): Readonly<Record<string, NodeText>> {
  if (text === null || Array.isArray(text) || !("fields" in text)) {
    throw new Error("expected a node");
  }

  return text.fields;
}

function readError(detail: Buffer): string | undefined {
  try {
    readNodeText(detail, "select 1");
    return undefined;
  } catch (error) {
    return (error as Error).message;
  }
}
