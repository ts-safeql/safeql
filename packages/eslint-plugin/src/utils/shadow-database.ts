import { PostgresDatabaseHost } from "@ts-safeql/engine";
import { quoteIdentifier } from "@ts-safeql/plugin-utils";
import { buildDatabaseInitializationFatalError } from "@ts-safeql/shared";
import postgres, { type Sql } from "postgres";
import { runWithFatalError } from "./fatal-worker-error";

export type DatabaseBuild = Readonly<{
  run(sql: Sql): Promise<void>;
}>;

export type ShadowConnection = Readonly<{
  host: PostgresDatabaseHost;
}>;

type ShadowDatabaseParams = Readonly<{ connectionUrl: string; name: string }>;

export class ShadowDatabase {
  private readonly connectionUrl: string;
  private readonly name: string;
  private readonly url: string;

  constructor({ connectionUrl, name }: ShadowDatabaseParams) {
    this.connectionUrl = connectionUrl;
    this.name = name;
    this.url = buildShadowDatabaseUrl(connectionUrl, name);
  }

  async open(build: DatabaseBuild): Promise<ShadowConnection> {
    const server = postgres(this.connectionUrl, { prepare: false, onnotice: () => {} });

    const buildAndConnect = async () => {
      await this.createDatabase(server);
      await this.runBuild(build);
      return await this.connect();
    };

    try {
      return await runWithFatalError(buildAndConnect, buildDatabaseInitializationFatalError);
    } finally {
      await server.end();
    }
  }

  private async createDatabase(server: Sql): Promise<void> {
    const name = quoteIdentifier(this.name);
    await this.stopSessions(server).catch(() => undefined);
    await server.unsafe(`DROP DATABASE IF EXISTS ${name}`).catch(() => undefined);
    await server.unsafe(`CREATE DATABASE ${name}`);
  }

  private async stopSessions(server: Sql): Promise<void> {
    const name = quoteIdentifier(this.name);

    await server.unsafe(`ALTER DATABASE ${name} ALLOW_CONNECTIONS false`);

    await server`
      SELECT pg_terminate_backend(pid) FROM pg_stat_activity
      WHERE datname = ${this.name}::name AND backend_type = 'client backend'
    `;
  }

  private async runBuild(build: DatabaseBuild): Promise<void> {
    const sql = connectToShadowDatabase(this.url);

    try {
      await build.run(sql);
    } finally {
      await sql.end();
    }
  }

  private async connect(): Promise<ShadowConnection> {
    const sql = connectToShadowDatabase(this.url);
    const host = new PostgresDatabaseHost({ key: this.url, sql, checkCatalogChanges: false });
    return { host };
  }
}

export function buildShadowDatabaseUrl(connectionUrl: string, name: string): string {
  const url = new URL(connectionUrl);
  url.pathname = `/${name}`;
  return url.toString();
}

function connectToShadowDatabase(url: string): Sql {
  return postgres(url, { prepare: false, fetch_types: false, onnotice: () => {} });
}
