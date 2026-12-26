import { afterAll, describe, expect, it } from "vitest";
import { TestDatabaseProvisioner } from "@ts-safeql/test-utils";
import { Kysely, PostgresDialect, sql } from "kysely";
import { Pool } from "pg";

const pool = new Pool({ connectionString: new TestDatabaseProvisioner().serverUrl, max: 1 });
const db = new Kysely<unknown>({ dialect: new PostgresDialect({ pool }) });

afterAll(() => db.destroy());

describe("results of PostgresDialect", () => {
  it("should have the array types the plugin gives them", async () => {
    // ARRANGE
    await sql`CREATE TYPE pg_temp.mood AS ENUM ('sad', 'happy')`.execute(db);

    const query = sql`
      SELECT
        ARRAY['sad', 'happy']::pg_temp.mood[] AS moods,
        ARRAY[ARRAY['sad'], ARRAY['happy']]::pg_temp.mood[] AS nested_moods,
        ARRAY[1.5]::numeric[] AS scores
    `;

    // ACT
    const { rows } = await query.execute(db);

    // ASSERT
    expect(rows).toEqual([
      { moods: "{sad,happy}", nested_moods: "{{sad},{happy}}", scores: [1.5] },
    ]);
  });
});
