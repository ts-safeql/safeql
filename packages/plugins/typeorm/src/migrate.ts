import type { MigrateContext } from "@ts-safeql/plugin-utils";
import fs from "fs";
import { createRequire } from "module";
import path from "path";
import type { Logger, MigrationInterface } from "typeorm";

type MigrationClass = new () => MigrationInterface;

type TsxApi = {
  require: {
    (id: string, fromFile: string): unknown;
    cache: Record<string, unknown>;
  };
};

const MIGRATION_FILE = /(?<!\.d)\.[mc]?[jt]s$/;
const INSTALLED_PACKAGE = /[\\/]node_modules[\\/]/;

const SILENT_LOGGER: Logger = {
  logQuery: () => {},
  logQueryError: () => {},
  logQuerySlow: () => {},
  logSchemaBuild: () => {},
  logMigration: () => {},
  log: () => {},
};

export async function runMigrations({ databaseUrl, migrationsDir }: MigrateContext) {
  const { DataSource, EntitySchema, MigrationExecutor } = await import("typeorm");

  const entityWithTypeormSetup = new EntitySchema({
    name: "safeql_typeorm_setup",
    columns: {
      id: { type: "uuid", primary: true, generated: "uuid" },
      name: { type: "citext", generatedType: "STORED", asExpression: "''" },
    },
  });

  const dataSource = new DataSource({
    type: "postgres",
    url: databaseUrl,
    entities: [entityWithTypeormSetup],
    migrations: loadMigrations(path.resolve(migrationsDir)),
    logger: SILENT_LOGGER,
  });

  await dataSource.initialize();

  try {
    await dataSource.runMigrations({ transaction: "each" });
  } catch (cause) {
    const [failed] = await new MigrationExecutor(dataSource).getPendingMigrations();
    const reason = cause instanceof Error ? cause.message : String(cause);
    throw new Error(`TypeORM migration failed (in "${failed?.name}"): ${reason}`, { cause });
  } finally {
    await dataSource.destroy();
  }
}

function loadMigrations(folder: string): MigrationClass[] {
  const tsx = loadTsx();
  const { cache } = tsx.require;
  const cachedBefore = new Set(Object.keys(cache));

  const load = (files: string[]) => {
    return files
      .flatMap((file) => Object.values(tsx.require(path.join(folder, file), import.meta.url) ?? {}))
      .filter(isMigrationClass);
  };

  try {
    const files = fs.readdirSync(folder).filter((file) => MIGRATION_FILE.test(file));
    const listedInIndex = load(files.filter((file) => file.startsWith("index.")));
    const migrations = listedInIndex.length > 0 ? listedInIndex : load(files);

    if (migrations.length === 0) {
      throw new Error(`No TypeORM migration class is exported in "${folder}".`);
    }

    return migrations;
  } finally {
    for (const file of Object.keys(cache)) {
      if (!cachedBefore.has(file) && !INSTALLED_PACKAGE.test(file)) {
        delete cache[file];
      }
    }
  }
}

function isMigrationClass(value: unknown): value is MigrationClass {
  return typeof value === "function" && typeof value.prototype?.up === "function";
}

function loadTsx(): TsxApi {
  try {
    const tsx: TsxApi = createRequire(import.meta.url)("tsx/cjs/api");
    return tsx;
  } catch (cause) {
    throw new Error(
      'SafeQL could not load "tsx", which is required to run TypeORM migrations. ' +
        "Install it in your project (e.g. `npm i -D tsx`).",
      { cause },
    );
  }
}
