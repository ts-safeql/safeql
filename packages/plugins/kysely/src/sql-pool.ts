import type { MigrateContext } from "@ts-safeql/plugin-utils";
import type { PostgresCursor, PostgresPool, PostgresPoolClient, PostgresQueryResult } from "kysely";

type Sql = MigrateContext["sql"];
type ReservedSql = Awaited<ReturnType<Sql["reserve"]>>;

const UNKNOWN_TYPE = 705;

/** The pool that Kysely's `PostgresDialect` needs, over a connection that is already open. */
export class SqlPool implements PostgresPool {
  readonly options = {};

  constructor(private readonly sql: Sql) {}

  async connect(): Promise<PostgresPoolClient> {
    await this.openBeforeReserving();
    return new SqlPoolClient(await this.sql.reserve());
  }

  async end(): Promise<void> {}

  private async openBeforeReserving(): Promise<void> {
    await this.sql`SELECT 1`;
  }
}

class SqlPoolClient implements PostgresPoolClient {
  constructor(private readonly sql: ReservedSql) {}

  query<R>(text: string, values: readonly unknown[]): Promise<PostgresQueryResult<R>>;
  query<R>(cursor: PostgresCursor<R>): PostgresCursor<R>;
  query(source: string | PostgresCursor<unknown>, values: readonly unknown[] = []): unknown {
    if (typeof source !== "string") {
      throw new Error("Kysely migrations can't stream query results.");
    }

    return this.runQuery(source, values);
  }

  release(): void {
    this.sql.release();
  }

  private async runQuery(text: string, values: readonly unknown[]) {
    const parameters = values.map((value) => this.sql.typed(encodeValue(value), UNKNOWN_TYPE));
    const result = await this.sql.unsafe(text, parameters);
    return { command: result.command, rowCount: result.count, rows: [...result] };
  }
}

function encodeValue(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (ArrayBuffer.isView(value)) {
    const bytes = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
    return `\\x${bytes.toString("hex")}`;
  }

  if (Array.isArray(value)) {
    return `{${value.map(encodeElement).join()}}`;
  }

  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

function encodeElement(element: unknown): string {
  const encoded = encodeValue(element);

  if (encoded === null) {
    return "NULL";
  }

  return Array.isArray(element) ? encoded : `"${encoded.replaceAll(/["\\]/g, "\\$&")}"`;
}
