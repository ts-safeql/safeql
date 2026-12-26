import dedent from "dedent";
import { describe, expect, it } from "vitest";
import { ParseError, findParameters, parse } from "../src/index";
import { countStatements } from "../src/tokens";

describe("parse", () => {
  it("should give node locations as byte offsets", () => {
    // ARRANGE
    const sql = "select 'é', id from member";

    // ACT
    const tree = parse(sql);

    // ASSERT
    expect(tree).toMatchObject({
      stmts: [
        {
          stmt: {
            SelectStmt: {
              targetList: [{ ResTarget: { location: 7 } }, { ResTarget: { location: 13 } }],
            },
          },
        },
      ],
    });
  });

  it("should report a syntax error at its 1-based character position", () => {
    // ARRANGE
    const sql = "select 'é' frm member";

    // ACT
    const error = readError(() => parse(sql));

    // ASSERT
    expect(error).toEqual({ message: 'syntax error at or near "member"', position: 16 });
  });

  it("should report a statement that stops early at the end of input", () => {
    // ARRANGE
    const sql = dedent`
      select id
      from member
      where
    `;

    // ACT
    const error = readError(() => parse(sql));

    // ASSERT
    expect(error).toEqual({ message: "syntax error at end of input", position: 28 });
  });

  it("should reject an empty query without a position", () => {
    // ACT
    const error = readError(() => parse(""));

    // ASSERT
    expect(error).toEqual({ message: "Query cannot be empty", position: null });
  });

  it("should read ON CONFLICT DO SELECT", () => {
    // ARRANGE
    const sql =
      "insert into member (id) values (1) on conflict (id) do select for update returning id";

    // ACT
    const tree = parse(sql);

    // ASSERT
    expect(tree).toMatchObject({
      stmts: [
        {
          stmt: {
            InsertStmt: {
              onConflictClause: { action: "ONCONFLICT_SELECT", lockStrength: "LCS_FORUPDATE" },
            },
          },
        },
      ],
    });
  });

  it("should read IGNORE NULLS on a window function", () => {
    // ARRANGE
    const sql = "select lag(id) ignore nulls over () from member";

    // ACT
    const tree = parse(sql);

    // ASSERT
    expect(tree).toMatchObject({
      stmts: [
        {
          stmt: {
            SelectStmt: { targetList: [{ ResTarget: { val: { FuncCall: { ignore_nulls: 1 } } } }] },
          },
        },
      ],
    });
  });

  it("should count FETCH ALL as every row a 64-bit server can fetch", () => {
    // ARRANGE
    const sql = "fetch all from member_cursor";

    // ACT
    const tree = parse(sql);

    // ASSERT
    expect(tree).toMatchObject({
      stmts: [{ stmt: { FetchStmt: { howMany: Number(2n ** 63n - 1n) } } }],
    });
  });

  it("should report a NULL path in JSON_TABLE at the path", () => {
    // ARRANGE
    const sql = "select * from json_table('{}', null columns (id int path '$'))";

    // ACT
    const error = readError(() => parse(sql));

    // ASSERT
    expect(error).toEqual({
      message: "only string constants are supported in JSON_TABLE path specification",
      position: 32,
    });
  });

  it("should keep every character of an escape string", () => {
    // ARRANGE
    const sql = String.raw`select E'\uFEFFa\😀\v'`;

    // ACT
    const tree = parse(sql);

    // ASSERT
    expect(tree).toMatchObject({
      stmts: [
        {
          stmt: {
            SelectStmt: {
              targetList: [{ ResTarget: { val: { A_Const: { sval: { sval: "\uFEFFa😀\v" } } } } }],
            },
          },
        },
      ],
    });
  });

  it("should lowercase only the ASCII letters of an unquoted name", () => {
    // ARRANGE
    const sql = "SELECT ÉCOLE FROM MEMBER";

    // ACT
    const tree = parse(sql);

    // ASSERT
    expect(tree).toMatchObject({
      stmts: [
        {
          stmt: {
            SelectStmt: {
              targetList: [
                { ResTarget: { val: { ColumnRef: { fields: [{ String: { sval: "École" } }] } } } },
              ],
              fromClause: [{ RangeVar: { relname: "member" } }],
            },
          },
        },
      ],
    });
  });

  it("should read a list longer than a JavaScript call can take", () => {
    // ARRANGE
    const types = Array.from({ length: 150_000 }, () => "int");
    const sql = `drop aggregate total (int order by ${types.join()})`;

    // ACT
    const tree = parse(sql);

    // ASSERT
    expect(tree).toMatchObject({
      stmts: [{ stmt: { DropStmt: { removeType: "OBJECT_AGGREGATE" } } }],
    });
  });

  it("should stop at PostgreSQL's nesting limit", () => {
    // ARRANGE
    const sql = `select ${"(".repeat(20_000)}1${")".repeat(20_000)}`;

    // ACT
    const error = readError(() => parse(sql));

    // ASSERT
    expect(error).toEqual({ message: 'memory exhausted at or near "("', position: 10_004 });
  });

  it("should report a tree too deep to build instead of crashing", () => {
    // ARRANGE
    const sql = `select 1${" + 1".repeat(200_000)}`;

    // ACT
    const error = readError(() => parse(sql));

    // ASSERT
    expect(error).toEqual({ message: "stack depth limit exceeded", position: null });
  });
});

describe("findParameters", () => {
  it("should find placeholders outside strings, quoted names and comments", () => {
    // ARRANGE
    const sql = `select 'é$1', "$1", $f$ $1 $f$, a$1 /* $1 */ -- $1\n, $02`;

    // ACT
    const parameters = findParameters(sql);

    // ASSERT
    expect(parameters).toEqual([{ number: 2, start: 53, end: 56 }]);
  });

  it("should count an unpaired surrogate as one character", () => {
    // ACT
    const error = readError(() => findParameters("select '\uDC00', 'open"));

    // ASSERT
    expect(error).toEqual({
      message: `unterminated quoted string at or near "'open"`,
      position: 13,
    });
  });

  it("should reject a UESCAPE character longer than one byte", () => {
    // ACT
    const error = readError(() => findParameters("select U&'é0041' uescape 'é', $1"));

    // ASSERT
    expect(error).toEqual({
      message: `invalid Unicode escape character at or near "'é'"`,
      position: 26,
    });
  });

  it(
    "should read a long dashed comment after a string without slowing down",
    { timeout: 1000 },
    () => {
      // ARRANGE
      const sql = `select $1, 'x' ${"-".repeat(46)}`;

      // ACT
      const parameters = findParameters(sql);

      // ASSERT
      expect(parameters).toEqual([{ number: 1, start: 7, end: 9 }]);
    },
  );

  it("should report text the scanner rejects", () => {
    // ACT
    const error = readError(() => findParameters("select $1, 'open"));

    // ASSERT
    expect(error).toEqual({
      message: `unterminated quoted string at or near "'open"`,
      position: 12,
    });
  });
});

describe("countStatements", () => {
  it("should split only at a semicolon outside strings and comments", () => {
    // ARRANGE
    const sql = String.raw`select E'\';'; /* a /* ; */ ; */ select 2`;

    // ACT
    const count = countStatements(sql);

    // ASSERT
    expect(count).toBe(2);
  });

  it("should leave out empty statements", () => {
    // ACT
    const count = countStatements("; select 1;; -- done;\n");

    // ASSERT
    expect(count).toBe(1);
  });
});

function readError(run: () => unknown) {
  try {
    run();
  } catch (error) {
    if (error instanceof ParseError) {
      return { message: error.message, position: error.position };
    }

    throw error;
  }

  throw new Error("expected an error");
}
