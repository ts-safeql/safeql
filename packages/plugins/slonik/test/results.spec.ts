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
        ARRAY[date '2020-01-01'] AS dates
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
    });
  });
});
