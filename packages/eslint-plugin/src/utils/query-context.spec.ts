import { normalizeIndent } from "@ts-safeql/shared";
import { describe, expect, it } from "vitest";
import { getQueryContext } from "./query-context";

describe("getQueryContext", () => {
  it("should parse queries with JOINs", () => {
    // ARRANGE
    const query = normalizeIndent`
      SELECT a.name, b.age
      FROM tbl1 a
      INNER JOIN tbl2 b ON a.id = b.id
      WHERE b.age > 30
    `;

    // ACT
    const context = getQueryContext(query);

    // ASSERT
    expect(context).toMatchInlineSnapshot(`
      [
        "SELECT",
        "FROM",
        "INNER JOIN",
        "ON",
        "WHERE",
      ]
    `);
  });

  it("should parse queries with nested functions", () => {
    // ARRANGE
    const query = normalizeIndent`
      SELECT id, COUNT(*) AS total
      FROM (
        SELECT id FROM tbl WHERE col = 5
      ) subquery
      GROUP BY id
    `;

    // ACT
    const context = getQueryContext(query);

    // ASSERT
    expect(context).toMatchInlineSnapshot(`
      [
        "SELECT",
        "FROM",
        [
          "SELECT",
          "FROM",
          "WHERE",
        ],
        "GROUP BY",
      ]
    `);
  });

  it("should parse queries with window functions", () => {
    // ARRANGE
    const query = normalizeIndent`
      SELECT id, ROW_NUMBER() OVER (PARTITION BY category ORDER BY created_at) AS row_num
      FROM tbl
    `;

    // ACT
    const context = getQueryContext(query);

    // ASSERT
    expect(context).toMatchInlineSnapshot(`
      [
        "SELECT",
        [
          "PARTITION BY",
          "ORDER BY",
        ],
        "FROM",
      ]
    `);
  });

  it("should parse queries with multiple WITH clauses", () => {
    // ARRANGE
    const query = normalizeIndent`
      WITH cte1 AS (
        SELECT id FROM tbl1
      ),
      cte2 AS (
        SELECT id FROM tbl2
      )
      SELECT * FROM cte1
      INNER JOIN cte2 ON cte1.id = cte2.id
    `;

    // ACT
    const context = getQueryContext(query);

    // ASSERT
    expect(context).toMatchInlineSnapshot(`
      [
        "WITH",
        [
          "SELECT",
          "FROM",
        ],
        [
          "SELECT",
          "FROM",
        ],
        "SELECT",
        "FROM",
        "INNER JOIN",
        "ON",
      ]
    `);
  });
});
