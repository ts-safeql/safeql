import { PostgresDatabaseHost } from "@ts-safeql/engine";
import { quoteIdentifier, quoteLiteral } from "@ts-safeql/plugin-utils";
import { buildDatabaseInitializationFatalError } from "@ts-safeql/shared";
import crypto from "node:crypto";
import postgres, { type Sql, type TransactionSql } from "postgres";
import z from "zod";
import { version as safeqlVersion } from "../../package.json";
import { runWithFatalError } from "./fatal-worker-error";

export const THIS_PROCESS = `${process.pid} ${performance.timeOrigin}`;

export type DatabaseBuild = Readonly<{
  key: readonly unknown[];
  version: string;
  isCurrent(sources: unknown): Promise<boolean>;
  run(sql: Sql): Promise<unknown>;
}>;

export type ShadowConnection = Readonly<{
  host: PostgresDatabaseHost;
  isReplaced(): Promise<boolean>;
}>;

type ShadowDatabaseParams = Readonly<{ connectionUrl: string; name: string }>;

type OpenOptions = Readonly<{ acceptAnyVersion: boolean }>;

type BuildParams = Readonly<{
  server: Sql;
  transaction: TransactionSql;
  build: DatabaseBuild;
  acceptAnyVersion: boolean;
}>;

const buildRecordSchema = z.object({ key: z.string(), version: z.string(), sources: z.unknown() });

type BuildRecord = z.infer<typeof buildRecordSchema>;

export class ShadowDatabase {
  private readonly connectionUrl: string;
  private readonly name: string;
  private readonly url: string;

  constructor({ connectionUrl, name }: ShadowDatabaseParams) {
    this.connectionUrl = connectionUrl;
    this.name = name;
    this.url = buildShadowDatabaseUrl(connectionUrl, name);
  }

  async open(build: DatabaseBuild, options: OpenOptions): Promise<ShadowConnection> {
    const server = postgres(this.connectionUrl, { max: 2, prepare: false, onnotice: () => {} });

    const buildAndConnect = async (transaction: TransactionSql) => {
      await this.waitForTurn(transaction);
      await this.buildUnlessCurrent({ server, transaction, build, ...options });
      return await this.connect();
    };

    try {
      return await runWithFatalError(
        () => server.begin(buildAndConnect),
        buildDatabaseInitializationFatalError,
      );
    } finally {
      await server.end();
    }
  }

  private async waitForTurn(transaction: TransactionSql): Promise<void> {
    await transaction
      .savepoint(async (attempt) => {
        await attempt`
          SELECT set_config(name, '0', true) FROM pg_settings WHERE name IN ${attempt(TIMEOUTS)}
        `;

        await attempt`
          SELECT pg_advisory_xact_lock(hashtextextended(${`safeql:${this.name}`}, 0))
        `;
      })
      .catch(() => undefined);
  }

  private async buildUnlessCurrent(params: BuildParams): Promise<void> {
    const { server, transaction, build, acceptAnyVersion } = params;
    const { user, connection } = server.options;
    const key = hash(build.key);
    const version = hash([safeqlVersion, user, connection, build.version]);
    const record = await this.readRecord(transaction);
    const isAccepted = record?.key === key && (acceptAnyVersion || record.version === version);
    const isCurrent = isAccepted && (await build.isCurrent(record.sources));

    if (isCurrent) {
      return;
    }

    await this.createDatabase(server);
    const sources = await this.runBuild(build);
    await this.writeRecord(transaction, { key, version, sources });
  }

  private async readRecord(transaction: TransactionSql): Promise<BuildRecord | undefined> {
    try {
      const [row] = await transaction.savepoint((attempt) => {
        return attempt`
          SELECT shobj_description(oid, 'pg_database') AS comment
          FROM pg_database WHERE datname = ${this.name}::name
        `;
      });

      return buildRecordSchema.parse(JSON.parse(row.comment));
    } catch {
      return undefined;
    }
  }

  private async writeRecord(transaction: TransactionSql, record: BuildRecord): Promise<void> {
    if (record.sources === undefined) {
      return;
    }

    const comment = quoteLiteral(JSON.stringify(record));

    await transaction
      .savepoint((attempt) => {
        return attempt.unsafe(`COMMENT ON DATABASE ${quoteIdentifier(this.name)} IS ${comment}`);
      })
      .catch(() => undefined);
  }

  private async createDatabase(server: Sql): Promise<void> {
    const name = quoteIdentifier(this.name);
    await this.stopSessions(server).catch(() => undefined);
    await server.unsafe(`DROP DATABASE IF EXISTS ${name}`).catch(() => undefined);
    await server.unsafe(`CREATE DATABASE ${name}`);
  }

  private async stopSessions(server: Sql): Promise<void> {
    const name = quoteIdentifier(this.name);

    await server.unsafe(`
      ALTER DATABASE ${name} ALLOW_CONNECTIONS false;
      COMMENT ON DATABASE ${name} IS NULL;
    `);

    await server`
      SELECT pg_terminate_backend(pid) FROM pg_stat_activity
      WHERE datname = ${this.name}::name AND backend_type = 'client backend'
    `;
  }

  private async runBuild(build: DatabaseBuild): Promise<unknown> {
    const sql = connectToShadowDatabase(this.url);

    try {
      return await build.run(sql);
    } finally {
      await sql.end();
    }
  }

  private async connect(): Promise<ShadowConnection> {
    const sql = connectToShadowDatabase(this.url);
    const host = new PostgresDatabaseHost({ key: this.url, sql, checkCatalogChanges: false });
    const id = await readDatabaseId(sql);

    return {
      host,
      isReplaced: async () => (await readDatabaseId(sql).catch(() => undefined)) !== id,
    };
  }
}

const TIMEOUTS = [
  "statement_timeout",
  "lock_timeout",
  "idle_in_transaction_session_timeout",
  "transaction_timeout",
];

export function buildShadowDatabaseUrl(connectionUrl: string, name: string): string {
  const url = new URL(connectionUrl);
  url.pathname = `/${name}`;
  return url.toString();
}

function connectToShadowDatabase(url: string): Sql {
  return postgres(url, { prepare: false, fetch_types: false, onnotice: () => {} });
}

async function readDatabaseId(sql: Sql): Promise<number> {
  const [{ oid }] = await sql`SELECT oid FROM pg_database WHERE datname = current_database()`;
  return oid;
}

function hash(parts: readonly unknown[]): string {
  return crypto.createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}
