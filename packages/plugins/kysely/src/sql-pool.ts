import type { MigrateContext } from "@ts-safeql/plugin-utils";
import type { PostgresCursor, PostgresPool, PostgresPoolClient, PostgresQueryResult } from "kysely";
import types from "pg-types";

type Sql = MigrateContext["sql"];
type ReservedSql = Awaited<ReturnType<Sql["reserve"]>>;

type PostgresValue = { toPostgres(encode: (value: unknown) => string | null): unknown };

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
    const result = await this.sql.unsafe(text, parameters).raw();
    const { columns = [] } = result;

    const rows = result.map((fields) => {
      return Object.fromEntries(
        columns.map(({ name, type }, index) => [name, decodeField(fields[index], type)]),
      );
    });

    return { command: result.command, rowCount: result.count, rows };
  }
}

function decodeField(field: Buffer | null, type: number): unknown {
  return field === null ? null : types.getTypeParser(type, "text")(field.toString());
}

function encodeValue(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  }

  if (value instanceof Date) {
    return encodeLocalDate(value);
  }

  if (ArrayBuffer.isView(value)) {
    const bytes = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
    return `\\x${bytes.toString("hex")}`;
  }

  if (Array.isArray(value)) {
    return `{${value.map(encodeElement).join()}}`;
  }

  if (typeof value !== "object") {
    return String(value);
  }

  return hasToPostgres(value) ? encodeValue(value.toPostgres(encodeValue)) : JSON.stringify(value);
}

function encodeLocalDate(date: Date): string {
  const minutes = -date.getTimezoneOffset();
  const local = new Date(date.getTime() + minutes * 60_000).toISOString().slice(0, -1);
  const offset = new Date(Math.abs(minutes) * 60_000).toISOString().slice(11, 16);
  return `${local}${minutes < 0 ? "-" : "+"}${offset}`;
}

function hasToPostgres(value: object): value is PostgresValue {
  return "toPostgres" in value && typeof value.toPostgres === "function";
}

function encodeElement(element: unknown): string {
  const encoded = encodeValue(element);

  if (encoded === null) {
    return "NULL";
  }

  return Array.isArray(element) ? encoded : `"${encoded.replaceAll(/["\\]/g, "\\$&")}"`;
}
