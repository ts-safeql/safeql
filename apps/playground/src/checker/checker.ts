import { PGlite } from "@electric-sql/pglite";
import {
  PostgresDatabaseHost,
  type PostgresDatabaseHostOptions,
} from "../../../../packages/engine/src/host/host";
import { runQueries } from "../../../../packages/eslint-plugin/src/workers/run-queries";
import type { WorkerRequest } from "../../../../packages/eslint-plugin/src/workers/check-sql.messages";
import { type LintResult, SafeQLLinter } from "./linter";
import { PGliteConnection } from "./pglite-connection";

export interface PlaygroundFiles {
  readonly schema: string;
  readonly code: string;
}

export interface SchemaError {
  readonly message: string;
  readonly position: number | null;
}

export type CheckResult =
  ({ readonly kind: "checked" } & LintResult) | ({ readonly kind: "schema-error" } & SchemaError);

interface OpenDatabase {
  readonly schema: string;
  readonly host: PostgresDatabaseHost;
}

export interface PlaygroundCheckerOptions {
  /**
   * Limits what the schema and the code can do, for input from a stranger. This is one layer: a
   * restricted check still has to run in a process that is locked down.
   */
  readonly isRestricted?: boolean;
}

const USE_AUTHOR_ROLE = `
  CREATE ROLE author NOSUPERUSER;
  GRANT CREATE ON DATABASE postgres TO author;
  GRANT CREATE ON SCHEMA public TO author;
  SET SESSION AUTHORIZATION author;
`;

export class PlaygroundChecker {
  private readonly isRestricted: boolean;
  private readonly linter: SafeQLLinter;
  private database: OpenDatabase | undefined;
  private lastCheck: Promise<unknown> = Promise.resolve();

  constructor({ isRestricted = false }: PlaygroundCheckerOptions = {}) {
    this.isRestricted = isRestricted;
    this.linter = new SafeQLLinter({
      isRestricted,
      answerRequests: (requests) => {
        return Promise.all(requests.map((request) => this.answerRequest(request)));
      },
    });
  }

  check(files: PlaygroundFiles): Promise<CheckResult> {
    const result = this.lastCheck.then(() => this.checkFiles(files));
    this.lastCheck = result.catch(() => {});
    return result;
  }

  private async checkFiles({ schema, code }: PlaygroundFiles): Promise<CheckResult> {
    try {
      await this.openDatabase(schema);
    } catch (error) {
      return { kind: "schema-error", ...toSchemaError(schema, error) };
    }

    return { kind: "checked", ...(await this.linter.lint(code)) };
  }

  private async openDatabase(schema: string): Promise<void> {
    if (this.database?.schema === schema) {
      return;
    }

    await this.database?.host.close();
    this.database = undefined;

    const database = await PGlite.create();
    const connection: unknown = new PGliteConnection(database);
    const sql = connection as PostgresDatabaseHostOptions["sql"];

    try {
      if (this.isRestricted) {
        await database.exec(USE_AUTHOR_ROLE);
      }

      await database.exec(schema);
      await database.exec("COMMIT; RESET ALL");
    } catch (error) {
      await database.close();
      throw error;
    }

    this.database = { schema, host: new PostgresDatabaseHost({ key: "playground", sql }) };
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
