import dedent from "dedent";
import { describe, expect, it } from "vitest";
import { type NodeText, readNodeTexts } from "./node-text";

describe("readNodeTexts", () => {
  it("should read a node with its fields, lists and null pointers", () => {
    // ARRANGE
    const detail = '{RESTARGET :name <> :indirection ("a") :val {A_CONST :location 7}}\n';

    // ACT
    const tree = readTree(Buffer.from(detail));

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
    const detail = '(7 2147483648 -2147483648 -2147483649 1.5 true "a" b101 x1F word)\n';

    // ACT
    const tree = readTree(Buffer.from(detail));

    // ASSERT
    expect(tree).toEqual([
      { kind: "Integer", text: "7" },
      { kind: "Float", text: "2147483648" },
      { kind: "Integer", text: "-2147483648" },
      { kind: "Float", text: "-2147483649" },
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
    const tree = readTree(Buffer.from(detail));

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
    const tree = readTree(Buffer.from(detail));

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
    const tree = readTree(Buffer.from(detail));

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
    const tree = readTree(Buffer.from(`${detail}\n`));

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
    const tree = readTree(Buffer.from(`${detail}\n`));

    // ASSERT
    const constant = readFields(readFields(readItem(tree, 0)).val);
    expect(constant.val).toEqual({ kind: "Float", text: "1234567890".repeat(8) });
  });

  it("should join a character PostgreSQL splits across lines", () => {
    // ARRANGE
    const dump = Buffer.from(`"${"Ü".repeat(50)}"`);
    const detail = Buffer.concat([dump.subarray(0, 78), NEWLINE, dump.subarray(78), NEWLINE]);

    // ACT
    const tree = readTree(detail);

    // ASSERT
    expect(tree).toEqual({ kind: "String", text: "Ü".repeat(50) });
  });

  it("should keep the newlines inside a string", () => {
    // ARRANGE
    const detail = '("\\\nbegin\\\nend")\n';

    // ACT
    const tree = readTree(Buffer.from(detail));

    // ASSERT
    expect(tree).toEqual([{ kind: "String", text: "\nbegin\nend" }]);
  });

  it("should read every text that PostgreSQL wraps into the same lines", () => {
    // ARRANGE
    const detail = `"${"x".repeat(60)}\\\nab\\\ncdefghijklmn"\n`;

    // ACT
    const trees = readNodeTexts(Buffer.from(detail));

    // ASSERT
    expect(trees).toEqual([
      { kind: "String", text: `${"x".repeat(60)} ab\ncdefghijklmn` },
      { kind: "String", text: `${"x".repeat(60)}\nab cdefghijklmn` },
    ]);
  });

  it("should reject a text that unwraps into too many readings to compare", () => {
    // ARRANGE
    const lines = Array.from({ length: 14 }, () => "1".repeat(78));

    // ACT
    const error = readError(Buffer.from(`${lines.join("\n")}\n`));

    // ASSERT
    expect(error).toBe("the node text unwraps into more than 4096 readings");
  });

  it("should reject a line longer than PostgreSQL prints before trying each wrap", () => {
    // ARRANGE
    const lines = [...Array.from({ length: 25 }, () => "a".repeat(78)), "a".repeat(79)];

    // ACT
    const error = readError(Buffer.from(`${lines.join("\n")}\n`));

    // ASSERT
    expect(error).toBe("the node text cannot be unwrapped into what PostgreSQL printed");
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

function readTree(detail: Uint8Array): NodeText {
  const [tree, ...others] = readNodeTexts(detail);

  if (others.length > 0) {
    throw new Error(`expected one reading, got ${others.length + 1}`);
  }

  return tree;
}

function readError(detail: Buffer): string | undefined {
  try {
    readNodeTexts(detail);
    return undefined;
  } catch (error) {
    return (error as Error).message;
  }
}
