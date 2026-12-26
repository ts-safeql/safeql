import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool, sql, type DatabasePool } from "slonik";
import { TestDatabaseProvisioner } from "@ts-safeql/test-utils";

let pool: DatabasePool;

beforeAll(async () => {
  pool = await createPool(new TestDatabaseProvisioner().serverUrl);
});

afterAll(() => pool.end());

describe("results of Slonik's default parsers", () => {
  it("should have the types the plugin gives them", async () => {
    // ARRANGE
    const query = sql.unsafe`
      SELECT
        1::int8 AS int8,
        1.5::numeric AS numeric,
        date '2020-01-01' AS date,
        timestamp '2020-01-01' AS timestamp,
        timestamptz '2020-01-01' AS timestamptz,
        interval '1 day' AS interval,
        gen_random_uuid() AS uuid,
        '{"a":1}'::jsonb AS jsonb,
        point(1, 2) AS point,
        ARRAY[1::int8] AS int8s,
        ARRAY[date '2020-01-01'] AS dates,
        '[1,2)'::int4range AS int4range,
        '[1,2)'::int8range AS int8range,
        '[1.5,2)'::numrange AS numrange,
        '[2020-01-01,2020-02-01)'::daterange AS daterange,
        '[2020-01-01,2020-02-01)'::tsrange AS tsrange,
        '[2020-01-01,2020-02-01)'::tstzrange AS tstzrange
    `;

    // ACT
    const row = await pool.one(query);

    // ASSERT
    expect(row).toEqual({
      int8: 1n,
      numeric: 1.5,
      date: "2020-01-01",
      timestamp: expect.any(Number),
      timestamptz: expect.any(Number),
      interval: 86400,
      uuid: expect.any(String),
      jsonb: { a: 1 },
      point: { x: 1, y: 2 },
      int8s: [1n],
      dates: ["2020-01-01"],
      int4range: expect.objectContaining({ lower: 1, upper: 2 }),
      int8range: expect.objectContaining({ lower: "1", upper: "2" }),
      numrange: expect.objectContaining({ lower: 1.5, upper: 2 }),
      daterange: expect.objectContaining({ lower: "2020-01-01", upper: "2020-02-01" }),
      tsrange: expect.objectContaining({ lower: expect.any(Date), upper: expect.any(Date) }),
      tstzrange: expect.objectContaining({ lower: expect.any(Date), upper: expect.any(Date) }),
    });
  });

  it("should have an array of an enum as text", async () => {
    // ARRANGE
    const query = sql.unsafe`
      SELECT
        ARRAY['sad', 'happy']::pg_temp.mood[] AS moods,
        ARRAY[ARRAY['sad'], ARRAY['happy']]::pg_temp.mood[] AS nested_moods
    `;

    // ACT
    const row = await pool.connect(async (connection) => {
      await connection.query(sql.unsafe`CREATE TYPE pg_temp.mood AS ENUM ('sad', 'happy')`);
      return connection.one(query);
    });

    // ASSERT
    expect(row).toEqual({ moods: "{sad,happy}", nested_moods: "{{sad},{happy}}" });
  });
});
