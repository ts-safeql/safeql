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
   * For code from a stranger: ignores its ESLint comments and checks up to 100 queries. This doesn't
   * limit the schema, which runs as a superuser. The process that runs the check has to contain it.
   */
  readonly isRestricted?: boolean;
}

export class PlaygroundChecker {
  private readonly linter: SafeQLLinter;
  private database: OpenDatabase | undefined;
  private emptyDatabase: PGlite | undefined;
  private lastCheck: Promise<unknown> = Promise.resolve();

  constructor({ isRestricted = false }: PlaygroundCheckerOptions = {}) {
    this.linter = new SafeQLLinter({
      isRestricted,
      answerRequests: (requests) => {
        return Promise.all(requests.map((request) => this.answerRequest(request)));
      },
    });
  }

  /** Starts the database of the next schema, so that its check doesn't wait for it. */
  async prepare(): Promise<void> {
    this.emptyDatabase ??= await PGlite.create();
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

    const database = this.emptyDatabase ?? (await PGlite.create());
    this.emptyDatabase = undefined;
    const connection: unknown = new PGliteConnection(database);
    const sql = connection as PostgresDatabaseHostOptions["sql"];

    try {
      await database.exec(schema);
      await database.exec("COMMIT; RESET ALL");
      await assertRunning(database);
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

/** PGlite gives no error for a statement that breaks it. It only stops answering the next ones. */
async function assertRunning(database: PGlite): Promise<void> {
  const [answer] = await database.exec("SELECT 1").catch(() => []);

  if (!answer?.rows.length) {
    throw new Error("The database stopped while it ran the schema.");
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
