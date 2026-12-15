import { nanoid } from "nanoid";
import postgres from "postgres";

export class TestDatabaseProvisioner {
  readonly serverUrl: string;

  constructor() {
    this.serverUrl = process.env.SAFEQL_TEST_DATABASE_URL || DEFAULT_SERVER_URL;
  }

  async create(options?: { databaseName?: string }): Promise<TestDatabaseHandle> {
    const databaseName = options?.databaseName ?? this.generateDatabaseName();

    await this.runOnServer((admin) => admin`CREATE DATABASE ${admin(databaseName)}`);

    return new TestDatabaseHandle({ provisioner: this, name: databaseName });
  }

  generateDatabaseName(): string {
    return `safeql_test_${nanoid()}`;
  }

  buildDatabaseUrl(databaseName: string): string {
    const url = new URL(this.serverUrl);
    url.pathname = `/${databaseName}`;
    return url.toString();
  }

  async removeDatabase(databaseName: string): Promise<void> {
    await this.runOnServer(
      (admin) => admin`DROP DATABASE IF EXISTS ${admin(databaseName)} WITH (FORCE)`,
    );
  }

  private async runOnServer(statement: (admin: postgres.Sql) => PromiseLike<unknown>) {
    const admin = postgres(this.serverUrl, { max: 1 });

    try {
      await statement(admin);
    } finally {
      await admin.end();
    }
  }
}

type TestDatabaseHandleParams = { provisioner: TestDatabaseProvisioner; name: string };

export class TestDatabaseHandle {
  readonly name: string;
  readonly url: string;
  readonly sql: postgres.Sql;
  private readonly provisioner: TestDatabaseProvisioner;

  constructor(params: TestDatabaseHandleParams) {
    this.provisioner = params.provisioner;
    this.name = params.name;
    this.url = params.provisioner.buildDatabaseUrl(params.name);
    this.sql = postgres(this.url);
  }

  async remove(): Promise<void> {
    await this.sql.end();
    await this.provisioner.removeDatabase(this.name);
  }
}

const DEFAULT_SERVER_URL = "postgres://postgres:postgres@localhost:55432/postgres";
