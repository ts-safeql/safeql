import assert from "assert";
import { describe, it } from "vitest";
import { createTypedSqlTag, sql } from "../src/index";

describe("sql", () => {
  it("should expose text and values for node-pg", () => {
    // ARRANGE
    const firstName = "John";

    // ACT
    const query = sql`SELECT * FROM users WHERE first_name = ${firstName}`;

    // ASSERT
    assert.deepEqual(query.text, "SELECT * FROM users WHERE first_name = $1");
    assert.deepEqual(query.values, ["John"]);
  });

  it("should number multiple values in order", () => {
    // ARRANGE
    const [id, firstName] = [5, "John"];

    // ACT
    const query = sql`SELECT * FROM users WHERE id = ${id} AND first_name = ${firstName}`;

    // ASSERT
    assert.deepEqual(query.text, "SELECT * FROM users WHERE id = $1 AND first_name = $2");
    assert.deepEqual(query.values, [5, "John"]);
  });

  it("should give a query without values an empty values list", () => {
    // ARRANGE
    const text = "SELECT * FROM users";

    // ACT
    const query = sql`SELECT * FROM users`;

    // ASSERT
    assert.deepEqual(query.text, text);
    assert.deepEqual(query.values, []);
  });

  it("should expose query for sequelize, identical to text", () => {
    // ARRANGE
    const actualQuery = "SELECT * FROM users WHERE first_name = $1";

    // ACT
    const query = sql`SELECT * FROM users WHERE first_name = ${"John"}`;

    // ASSERT
    assert.deepEqual(query.text, actualQuery);
    assert.deepEqual(query.query, actualQuery);
  });
});

describe("createTypedSqlTag", () => {
  it("should accept only string values when typed as string", () => {
    // ARRANGE
    const sql = createTypedSqlTag<string>();

    // @ts-expect-error - should not allow number
    void sql`SELECT * FROM users WHERE id = ${5}`;

    // @ts-expect-error - should not allow Date
    void sql`SELECT * FROM users WHERE created_at < ${new Date()}`;

    // ACT
    const query = sql`SELECT * FROM users WHERE first_name = ${"John"}`;

    // ASSERT
    assert.deepEqual(query.text, "SELECT * FROM users WHERE first_name = $1");
    assert.deepEqual(query.values, ["John"]);
  });

  it("should accept only the value types it is created with", () => {
    // ARRANGE
    const typedSql1 = createTypedSqlTag<number>();

    void typedSql1`SELECT * FROM users WHERE id = ${5}`;
    // @ts-expect-error - should allow only number
    void typedSql1`SELECT * FROM users WHERE created_at = ${new Date()}`;

    const typedSql2 = createTypedSqlTag<string | number | Date>();

    // @ts-expect-error - boolean is not allowed
    void typedSql2`SELECT * FROM users WHERE is_active = ${true}`;

    // ACT
    const query = typedSql2`
    SELECT *
    FROM users
    WHERE TRUE
      AND id = ${5}
      AND created_at = ${new Date("2023-01-01")}
      AND first_name = ${"John"}
  `;

    // ASSERT
    assert.deepEqual(
      query.text,
      `
    SELECT *
    FROM users
    WHERE TRUE
      AND id = $1
      AND created_at = $2
      AND first_name = $3
  `,
    );

    assert.deepEqual(query.values, [5, new Date("2023-01-01"), "John"]);
  });

  it("should pass each value through the transform", () => {
    // ARRANGE
    const sql = createTypedSqlTag<string | number | boolean | Date>({
      transform: (value) => {
        if (value instanceof Date) {
          return value.toISOString();
        }

        if (value === "foo") {
          return "bar";
        }
      },
    });

    // ACT
    const query = sql`
    SELECT *
    FROM users
    WHERE TRUE
      AND created_at = ${new Date("2023-01-01")}
      AND first_name = ${"foo"}`;

    // ASSERT
    assert.deepEqual(
      query.text,
      `
    SELECT *
    FROM users
    WHERE TRUE
      AND created_at = $1
      AND first_name = $2`,
    );

    assert.deepEqual(query.values, ["2023-01-01T00:00:00.000Z", "bar"]);
  });
});

describe("when a typed tag has a transform", () => {
  it("should run the transform once per value, when the tag is created", () => {
    // ARRANGE
    const transformed: unknown[] = [];

    const sql = createTypedSqlTag<number>({
      transform: (value) => {
        transformed.push(value);
        return value;
      },
    });

    // ACT
    const query = sql`SELECT * FROM member WHERE id = ${1} OR id = ${2} OR id = ${3}`;
    const transformedAtCreation = [...transformed];
    const { values } = query;

    // ASSERT
    assert.deepEqual(transformedAtCreation, [1, 2, 3]);
    assert.deepEqual(values, query.values);
    assert.deepEqual(transformed, [1, 2, 3]);
  });
});
