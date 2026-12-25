import { Db } from "@ts-safeql-demos/shared/client";
import postgres from "postgres";

export function check(client: Db) {
  const sql = postgres();

  client.queryOne<{
    id: number;
    post_id: number | null;
    metadata: any | null;
    body: string | null;
  }>(sql`
    SELECT * FROM comments
  `);

  client.queryOne<{
    id: number;
    post_id: number | null;
    metadata: any | null;
    body: string | null;
  }>(sql`
    SELECT * FROM comments
  `);

  client.query<{
    id: number;
    date_local: Date;
    date_utc: Date;
    just_date: Date;
  }>(sql`
    INSERT INTO test_date_columns (date_local, date_utc, just_date)
    VALUES (${new Date()}, ${new Date()}, ${new Date()})
    RETURNING *
  `);
}
