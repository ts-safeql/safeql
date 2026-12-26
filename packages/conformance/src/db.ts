import crypto from "node:crypto";
import postgres from "postgres";
import { describeError } from "@ts-safeql/shared";

export type Sql = postgres.Sql<Record<string, unknown>>;
export type ReservedSql = postgres.ReservedSql<Record<string, unknown>>;

type NoticeListener = (notice: postgres.Notice) => void;

interface OpenServerOptions {
  readonly url: string;
  readonly env: NodeJS.ProcessEnv;
  readonly poolSize: number;
}

interface RunWithThrowawayDatabaseOptions<T> {
  readonly label: string;
  readonly use: (db: ThrowawayDatabaseHandle) => Promise<T>;
}

export class ConformanceServerHandle {
  readonly serverUrl: URL;
  readonly admin: Sql;

  constructor(serverUrl: URL, admin: Sql) {
    this.serverUrl = serverUrl;
    this.admin = admin;
  }

  static open({ url, env, poolSize }: OpenServerOptions): ConformanceServerHandle {
    const serverUrl = checkServer(url, env);
    return new ConformanceServerHandle(serverUrl, openPool(serverUrl, poolSize));
  }

  async loadServerVersion(): Promise<number> {
    const [row] = await this.admin<{ server_version_num: string }[]>`show server_version_num`;
    return Number(row.server_version_num);
  }

  async runWithThrowawayDatabase<T>({
    label,
    use,
  }: RunWithThrowawayDatabaseOptions<T>): Promise<T> {
    const name = generateThrowawayDatabaseName(label);
    await this.admin.unsafe(`create database "${name}"`);
    const url = new URL(this.serverUrl);
    url.pathname = `/${name}`;
    const listeners = new Set<NoticeListener>();

    const sql = postgres(url.toString(), {
      max: 2,
      onnotice: (notice) => listeners.forEach((listen) => listen(notice)),
    });

    try {
      return await use(new ThrowawayDatabaseHandle({ url, sql, listeners }));
    } finally {
      await sql.end();
      await this.admin.unsafe(`drop database if exists "${name}" with (force)`);
    }
  }

  close(): Promise<void> {
    return this.admin.end();
  }
}

export const STATEMENT_TIMEOUT_MS = 5000;

export class RefusedServerError extends Error {}

export function checkServer(url: string, env: NodeJS.ProcessEnv): URL {
  const parsed = new URL(url);
  const port = parsed.port === "" ? SHARED_SERVER_PORT : Number(parsed.port);

  if (port === SHARED_SERVER_PORT && env.CI !== "true") {
    throw new RefusedServerError(
      `refusing port ${SHARED_SERVER_PORT} outside CI: start the servers in compose.yaml, or another throwaway cluster, and pass its URL`,
    );
  }

  return parsed;
}

const SHARED_SERVER_PORT = 5432;
const SILENT = { onnotice: () => undefined } as const;

export function openPool(url: URL, max: number): Sql {
  return postgres(url.toString(), { ...SILENT, max });
}

const MAX_IDENTIFIER = 63;

export function generateThrowawayDatabaseName(label: string): string {
  const nonce = crypto.randomBytes(4).toString("hex");
  const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, "_");
  const room = MAX_IDENTIFIER - "sq_conf_".length - nonce.length - 1;
  return `sq_conf_${slug.slice(-room)}_${nonce}`;
}

type SetupOutcome =
  { readonly kind: "ready" } | { readonly kind: "failed"; readonly message: string };

interface ThrowawayDatabaseFields {
  readonly url: URL;
  readonly sql: Sql;
  readonly listeners: Set<NoticeListener>;
}

export class ThrowawayDatabaseHandle {
  readonly url: URL;
  readonly sql: Sql;
  private readonly listeners: Set<NoticeListener>;

  constructor({ url, sql, listeners }: ThrowawayDatabaseFields) {
    this.url = url;
    this.sql = sql;
    this.listeners = listeners;
  }

  async runWithNoticeListener<T>(listener: NoticeListener, work: () => Promise<T>): Promise<T> {
    this.listeners.add(listener);

    try {
      return await work();
    } finally {
      this.listeners.delete(listener);
    }
  }

  async runSetup(setup: string): Promise<SetupOutcome> {
    if (setup.trim() === "") {
      return { kind: "ready" };
    }

    try {
      const session = await this.sql.reserve();

      try {
        await session.unsafe(setup).simple();
        await session.unsafe(KEEP_SEARCH_PATH_FOR_NEW_SESSIONS);
      } finally {
        session.release();
      }

      return { kind: "ready" };
    } catch (error) {
      const message = describeServerError(error);

      return {
        kind: "failed",
        message: isMissingExtension(error) ? `${message}\n${MISSING_EXTENSION_HINT}` : message,
      };
    }
  }

  async runInRolledBackTransaction<T>(
    work: (session: ReservedSessionHandle) => Promise<T>,
  ): Promise<T> {
    const connection = await this.sql.reserve();

    try {
      await connection.unsafe("begin");
      return await work(new ReservedSessionHandle(connection));
    } finally {
      await connection.unsafe("rollback").catch(() => undefined);
      connection.release();
    }
  }
}

const KEEP_SEARCH_PATH_FOR_NEW_SESSIONS = `
DO $$ BEGIN
  EXECUTE format('ALTER DATABASE %I SET search_path TO %s', current_database(), current_setting('search_path'));
END $$`;

const FEATURE_NOT_SUPPORTED = "0A000";
const UNDEFINED_FILE = "58P01";

const MISSING_EXTENSION_HINT =
  "The test server lacks this extension. Run `pnpm db:up` to rebuild the servers.";

export function isPostgresError(error: unknown): error is postgres.PostgresError {
  return error instanceof postgres.PostgresError;
}

function isMissingExtension(error: unknown): boolean {
  return (
    isPostgresError(error) &&
    [FEATURE_NOT_SUPPORTED, UNDEFINED_FILE].includes(error.code) &&
    error.message.includes("extension")
  );
}

export function describeServerError(error: unknown): string {
  const message = describeError(error);
  return isPostgresError(error) ? `${message} (${error.code})` : message;
}

export class ReservedSessionHandle {
  readonly connection: ReservedSql;

  constructor(connection: ReservedSql) {
    this.connection = connection;
  }

  async runInSavepoint(statement: string): Promise<unknown> {
    await this.connection.unsafe(OPEN_SAVEPOINT);

    try {
      await this.connection.unsafe(`${statement}; ${RELEASE_SAVEPOINT}`).simple();
      return undefined;
    } catch (error) {
      await this.connection.unsafe(`${ROLLBACK_SAVEPOINT}; ${RELEASE_SAVEPOINT}`).simple();
      return error ?? new Error("statement failed");
    }
  }

  async runInRolledBackSavepoint<T>(work: () => Promise<T>): Promise<T> {
    await this.connection.unsafe(OPEN_SAVEPOINT);

    try {
      return await work();
    } finally {
      await this.connection.unsafe(ROLLBACK_SAVEPOINT);
      await this.connection.unsafe(RELEASE_SAVEPOINT);
    }
  }

  async filterAccepted(literals: readonly string[]): Promise<string[]> {
    return await this.runInRolledBackSavepoint(async () => {
      await this.connection.unsafe(CREATE_RUNS_FUNCTION);

      const rows = await this.connection.unsafe<{ runs: boolean }[]>(STATEMENTS_THAT_RUN_QUERY, [
        literals.map((literal) => `select ${literal} is null`),
      ]);

      return literals.filter((_, index) => rows[index].runs);
    });
  }
}

const OPEN_SAVEPOINT = "savepoint conformance_attempt";
const ROLLBACK_SAVEPOINT = "rollback to savepoint conformance_attempt";
const RELEASE_SAVEPOINT = "release savepoint conformance_attempt";

const CREATE_RUNS_FUNCTION = `
  create function pg_temp.runs(statement text) returns boolean language plpgsql as $$
  begin
    execute statement;
    return true;
  exception when others or assert_failure or query_canceled then
    return false;
  end $$`;

const STATEMENTS_THAT_RUN_QUERY = `
  select pg_temp.runs(statement) as runs
    from pg_catalog.unnest($1::text[]) with ordinality item(statement, position)
   order by position`;
