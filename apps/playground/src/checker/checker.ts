import { PGlite } from "@electric-sql/pglite";
import {
  PostgresDatabaseHost,
  type PostgresDatabaseHostOptions,
} from "../../../../packages/engine/src/host/host";
import { runQueries } from "../../../../packages/eslint-plugin/src/workers/run-queries";
import type { WorkerRequest } from "../../../../packages/eslint-plugin/src/workers/check-sql.messages";
import { type LintResult, SafeQLLinter } from "./linter";
import { addJsonSchemaExtension } from "./json-schema-extension";
import { PGliteConnection } from "./pglite-connection";
import { type DatabaseTable, listTables } from "./tables";

export interface PlaygroundFiles {
  readonly schema: string;
  readonly code: string;
}

export interface SchemaError {
  readonly message: string;
  readonly position: number | null;
}

export type CheckResult =
  | ({ readonly kind: "checked"; readonly tables: readonly DatabaseTable[] } & LintResult)
  | ({ readonly kind: "schema-error" } & SchemaError);

interface OpenDatabase {
  readonly schema: string;
  readonly host: PostgresDatabaseHost;
  readonly tables: readonly DatabaseTable[];
}

/**
 * Runs a stranger's schema as a non-superuser role. For a schema that doesn't ask for more this
 * denies LOAD, COPY to a program, and reading host files. It is a first layer, not the boundary: a
 * schema can switch back to superuser, because PGlite always authenticates as its bootstrap
 * superuser. What contains a check is its sandbox — the locked-down process on the server, the
 * page's content security policy in the browser. The fake pg_jsonschema is trusted, so a schema can
 * still create it.
 */
const RESTRICT = `
  CREATE ROLE author NOSUPERUSER;
  GRANT CREATE, USAGE ON SCHEMA public TO author;
  DO $$ BEGIN EXECUTE format('GRANT CREATE ON DATABASE %I TO author', current_database()); END $$;
  SET SESSION AUTHORIZATION author;
`;

export class PlaygroundChecker {
  private readonly linter: SafeQLLinter;
  private database: OpenDatabase | undefined;
  private emptyDatabase: Blob | undefined;

  /** TypeORM's query builder can only be checked by running the entities in the code. */
  constructor({
    canRunCode = true,
    maxQueries,
  }: { canRunCode?: boolean; maxQueries?: number } = {}) {
    this.linter = new SafeQLLinter({
      canRunCode,
      maxQueries,
      answerRequests: (requests) => {
        return Promise.all(requests.map((request) => this.answerRequest(request)));
      },
    });
  }

  async check({ schema, code }: PlaygroundFiles): Promise<CheckResult> {
    let tables: readonly DatabaseTable[];

    try {
      ({ tables } = await this.openDatabase(schema));
    } catch (error) {
      return { kind: "schema-error", ...toSchemaError(schema, error) };
    }

    return { kind: "checked", tables, ...(await this.linter.lint(code)) };
  }

  private async openDatabase(schema: string): Promise<OpenDatabase> {
    if (this.database?.schema === schema) {
      return this.database;
    }

    await this.database?.host.close();
    this.database = undefined;

    const database = await this.createDatabase();
    const connection: unknown = new PGliteConnection(database);
    const sql = connection as PostgresDatabaseHostOptions["sql"];

    try {
      await addJsonSchemaExtension(database);
      await database.exec(RESTRICT);
      await database.exec(schema);
    } catch (error) {
      await database.close();
      throw error;
    }

    const host = new PostgresDatabaseHost({ key: "playground", sql });
    this.database = { schema, host, tables: await listTables(database) };
    return this.database;
  }

  /** A copy of an empty database starts much faster than a new one. */
  private async createDatabase(): Promise<PGlite> {
    if (this.emptyDatabase) {
      return PGlite.create({ loadDataDir: this.emptyDatabase });
    }

    const database = await PGlite.create();
    this.emptyDatabase = await database.dumpDataDir("none");
    return database;
  }

  private async answerRequest(request: WorkerRequest) {
    const outcomes = await runQueries(this.database!.host, request);
    return { version: 2, kind: "outcomes", outcomes } as const;
  }
}

function toSchemaError(schema: string, error: unknown): SchemaError {
  const { message, position } = error as Error & { position?: string };
  return { message, position: position === undefined ? null : toOffset(schema, Number(position)) };
}

/** PostgreSQL counts an emoji as one character, and JavaScript counts it as two. */
function toOffset(schema: string, position: number): number {
  return [...schema].slice(0, position - 1).join("").length;
}
