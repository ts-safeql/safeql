import type { PluginManager } from "@ts-safeql/plugin-utils";
import {
  buildMigrationFatalError,
  buildMigrationsPathFatalError,
  buildPluginFatalError,
} from "@ts-safeql/shared";
import fs from "node:fs";
import path from "node:path";
import type { Sql } from "postgres";
import { runWithFatalError } from "./fatal-worker-error";
import type { DatabaseBuild } from "./shadow-database";

type SqlFile = Readonly<{ file: string; text: string }>;

export class SqlMigrations implements DatabaseBuild {
  constructor(private readonly migrationsPath: string) {}

  async run(sql: Sql): Promise<void> {
    const files = await this.readFiles();

    for (const { file, text } of files) {
      await runWithFatalError(
        async () => sql.unsafe(text),
        (error) => buildMigrationFatalError({ file, error }),
      );
    }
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
      async () => ({ file, text: await fs.promises.readFile(file, "utf8") }),
      (error) => buildMigrationFatalError({ file, error }),
    );
  }
}

type PluginMigrationsParams = Readonly<{
  migrate: NonNullable<ReturnType<PluginManager["resolveMigrate"]>>;
  context: Readonly<{ databaseUrl: string; migrationsDir: string; projectDir: string }>;
}>;

export class PluginMigrations implements DatabaseBuild {
  constructor(private readonly params: PluginMigrationsParams) {}

  async run(sql: Sql): Promise<void> {
    const { migrate, context } = this.params;

    await runWithFatalError(
      () => migrate.handler({ ...context, sql }),
      (error) => buildPluginFatalError({ plugin: migrate.pluginName, error }),
    );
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
