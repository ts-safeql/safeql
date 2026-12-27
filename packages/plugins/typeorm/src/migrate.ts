import type { MigrateContext } from "@ts-safeql/plugin-utils";
import fs from "fs";
import { createRequire } from "module";
import path from "path";
import type { DataSource, Logger, MigrationInterface } from "typeorm";

type MigrationClass = { new (): MigrationInterface; prototype: MigrationInterface };

type TsxApi = {
  require: {
    (id: string, fromFile: string): unknown;
    cache: Record<string, unknown>;
  };
};

const MIGRATION_FILE = /(?<!\.d)\.[mc]?[jt]s$/;
const INSTALLED_PACKAGE = /[\\/]node_modules[\\/]/;

const FAILS_IN_TRANSACTION = /cannot run inside a transaction block|unsafe use of new value/;

const TYPEORM_EXTENSIONS: Record<string, RegExp> = {
  "uuid-ossp": /\buuid_\w+\(|\bgenerationStrategy\b/,
  citext: /\bcitext\b/,
  hstore: /\bhstore\b/,
  cube: /\bcube\b/,
  ltree: /\bltree\b/,
  postgis: /\b(geometry|geography)\b/,
  vector: /\b(vector|halfvec)\b/,
  btree_gist: /\bexclude\b/i,
};

const CREATE_METADATA_TABLE = `
  CREATE TABLE typeorm_metadata (
    "type" varchar NOT NULL, "database" varchar, "schema" varchar,
    "table" varchar, "name" varchar, "value" text
  )
`;

const SILENT_LOGGER: Logger = {
  logQuery: () => {},
  logQueryError: () => {},
  logQuerySlow: () => {},
  logSchemaBuild: () => {},
  logMigration: () => {},
  log: () => {},
};

export async function runMigrations(context: MigrateContext): Promise<void | false> {
  const migrations = loadMigrations(path.resolve(context.migrationsDir));

  if (migrations.length === 0) {
    return false;
  }

  const { DataSource } = await import("typeorm");

  const dataSource = new DataSource({
    type: "postgres",
    url: context.databaseUrl,
    migrations,
    logger: SILENT_LOGGER,
  });

  await dataSource.initialize();

  try {
    await dataSource.query(CREATE_METADATA_TABLE);

    for (const extension of listExtensions(migrations)) {
      await dataSource.query(`CREATE EXTENSION "${extension}"`).catch(() => {});
    }

    await runPending(dataSource, "each");
  } finally {
    await dataSource.destroy();
  }
}

async function runPending(dataSource: DataSource, transaction: "each" | "none"): Promise<void> {
  try {
    await dataSource.runMigrations({ transaction });
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);

    if (transaction === "each" && FAILS_IN_TRANSACTION.test(reason)) {
      return runPending(dataSource, "none");
    }

    const { MigrationExecutor } = await import("typeorm");
    const [failed] = await new MigrationExecutor(dataSource).getPendingMigrations();
    throw new Error(`TypeORM migration failed (in "${failed?.name}"): ${reason}`, { cause });
  }
}

function listExtensions(migrations: MigrationClass[]): string[] {
  const code = migrations.map(({ prototype }) => String(prototype.up)).join("\n");

  return Object.keys(TYPEORM_EXTENSIONS).filter((name) => {
    const createdHere = new RegExp(`create extension "?${name}\\b`, "i");
    return TYPEORM_EXTENSIONS[name].test(code) && !createdHere.test(code);
  });
}

function loadMigrations(folder: string): MigrationClass[] {
  const files = fs
    .readdirSync(folder, { encoding: "utf8", recursive: true })
    .filter((file) => MIGRATION_FILE.test(file));

  if (files.length === 0) {
    return [];
  }

  const tsx = loadTsx();
  const { cache } = tsx.require;
  const cachedBefore = new Set(Object.keys(cache));

  const load = (paths: string[]) => {
    const exported = paths
      .map((file) => tsx.require(path.join(folder, file), import.meta.url))
      .flatMap((exports) => [exports, ...Object.values(exports ?? {}).flat()])
      .filter(isMigrationClass);

    return [...new Set(exported)];
  };

  try {
    const listedInIndex = load(files.filter((file) => file.startsWith("index.")));
    return listedInIndex.length > 0 ? listedInIndex : load(files);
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
