import type { PluginManager } from "@ts-safeql/plugin-utils";
import {
  buildMigrationFatalError,
  buildMigrationsPathFatalError,
  buildPluginFatalError,
} from "@ts-safeql/shared";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Sql } from "postgres";
import type { PluginEntry } from "../workers/check-sql.messages";
import { runWithFatalError } from "./fatal-worker-error";
import { type DatabaseBuild, THIS_PROCESS } from "./shadow-database";

type SqlFile = Readonly<{ file: string; text: string }>;

export class SqlMigrations implements DatabaseBuild {
  readonly key = ["sql"];
  readonly version = THIS_PROCESS;

  constructor(private readonly migrationsPath: string) {}

  async isCurrent(sources: unknown): Promise<boolean> {
    return sources === this.hashFiles(await this.readFiles());
  }

  async run(sql: Sql): Promise<string> {
    const files = await this.readFiles();

    for (const { file, text } of files) {
      await runWithFatalError(
        async () => sql.unsafe(text),
        (error) => buildMigrationFatalError({ file, error }),
      );
    }

    return this.hashFiles(files);
  }

  private async readFiles(): Promise<SqlFile[]> {
    const { migrationsPath } = this;

    const files = await runWithFatalError(
      async () => listSqlFiles(migrationsPath),
      (error) => buildMigrationsPathFatalError({ migrationsPath, error }),
    );

    return await Promise.all(files.map((file) => this.readFile(file)));
  }

  private async readFile(file: string): Promise<SqlFile> {
    return await runWithFatalError(
      async () => ({ file, text: fs.readFileSync(file, "utf8") }),
      (error) => buildMigrationFatalError({ file, error }),
    );
  }

  private hashFiles(files: readonly SqlFile[]): string {
    const parts = files.map(({ file, text }) => [path.relative(this.migrationsPath, file), text]);
    return crypto.createHash("sha256").update(JSON.stringify(parts)).digest("hex");
  }
}

type PluginMigrationsParams = Readonly<{
  migrate: NonNullable<ReturnType<PluginManager["resolveMigrate"]>>;
  context: Readonly<{ databaseUrl: string; migrationsDir: string; projectDir: string }>;
  plugins: readonly PluginEntry[];
  isOutdated: boolean;
}>;

export class PluginMigrations implements DatabaseBuild {
  readonly key: readonly unknown[];
  readonly version = THIS_PROCESS;

  constructor(private readonly params: PluginMigrationsParams) {
    this.key = [params.context.migrationsDir, params.plugins];
  }

  async isCurrent(): Promise<boolean> {
    return !this.params.isOutdated;
  }

  async run(sql: Sql): Promise<null> {
    const { migrate, context } = this.params;

    await runWithFatalError(
      () => migrate.handler({ ...context, sql }),
      (error) => buildPluginFatalError({ plugin: migrate.pluginName, error }),
    );

    return null;
  }
}

function listSqlFiles(directory: string): string[] {
  return fs.readdirSync(directory).flatMap((name) => {
    const file = path.join(directory, name);

    if (fs.statSync(file).isDirectory()) {
      return listSqlFiles(file);
    }

    return file.endsWith(".sql") ? [file] : [];
  });
}
