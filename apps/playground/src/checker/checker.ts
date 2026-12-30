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

export class PlaygroundChecker {
  private readonly linter = new SafeQLLinter((requests) => {
    return Promise.all(requests.map((request) => this.answerRequest(request)));
  });

  private database: OpenDatabase | undefined;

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

    const database = await PGlite.create();
    const connection: unknown = new PGliteConnection(database);
    const sql = connection as PostgresDatabaseHostOptions["sql"];

    try {
      await addJsonSchemaExtension(database);
      await database.exec(schema);
    } catch (error) {
      await database.close();
      throw error;
    }

    const host = new PostgresDatabaseHost({ key: "playground", sql });
    this.database = { schema, host, tables: await listTables(database) };
    return this.database;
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
