import { createRequire } from "module";
import fs from "fs";
import path from "path";
import type { MigrateContext } from "@ts-safeql/plugin-utils";
import type { KyselyPlugin } from "kysely";
import type { Migration, MigrationProvider } from "kysely/migration";

export async function runMigrations(
  { databaseUrl, migrationsDir }: MigrateContext,
  plugins: KyselyPlugin[],
): Promise<void> {
  const { Kysely, PostgresDialect } = await loadForMigrations("kysely", () => import("kysely"));
  const { Migrator } = await loadKyselyMigration((specifier) => import(specifier));
  const { Pool } = await loadForMigrations("pg", () => import("pg"));

  const pool = new Pool({ connectionString: databaseUrl });

  try {
    const db = new Kysely<unknown>({ dialect: new PostgresDialect({ pool }), plugins });

    const migrator = new Migrator({
      db,
      provider: new TsxFileMigrationProvider(migrationsDir),
    });

    const { error, results } = await migrator.migrateToLatest();

    if (error !== undefined) {
      const failed = results?.find((result) => result.status === "Error");
      const where = failed ? ` (in "${failed.migrationName}")` : "";
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`Kysely migration failed${where}: ${reason}`);
    }
  } finally {
    await pool.end();
  }
}

export async function loadKyselyMigration(
  load: (specifier: string) => Promise<unknown>,
): Promise<typeof import("kysely/migration")> {
  for (const specifier of ["kysely/migration", "kysely"]) {
    const mod = await load(specifier).catch(() => undefined);

    if (isKyselyMigrationModule(mod)) {
      return mod;
    }
  }

  throw new Error(
    'SafeQL could not load the Kysely migrator. Install "kysely" in your project to run Kysely migrations.',
  );
}

const MIGRATION_FILE = /\.(?:m|c)?[jt]s$/;
const DECLARATION_FILE = /\.d\.(?:m|c)?ts$/;
const INSTALLED_PACKAGE = /[\\/]node_modules[\\/]/;

class TsxFileMigrationProvider implements MigrationProvider {
  constructor(private readonly migrationFolder: string) {}

  async getMigrations(): Promise<Record<string, Migration>> {
    const folder = path.resolve(this.migrationFolder);
    const files = fs
      .readdirSync(folder)
      .filter((file) => MIGRATION_FILE.test(file) && !DECLARATION_FILE.test(file))
      .sort();

    const migrations: Record<string, Migration> = {};
    const tsx = loadTsx();
    const cachedBefore = new Set(Object.keys(tsx.require.cache));

    try {
      for (const file of files) {
        const name = file.replace(MIGRATION_FILE, "");

        if (name in migrations) {
          throw new Error(
            `Duplicate Kysely migration name "${name}" (e.g. two files differing only by extension). Migration names must be unique.`,
          );
        }

        migrations[name] = loadMigrationModule(path.join(folder, file), tsx);
      }
    } finally {
      this.forgetProjectFiles(tsx.require.cache, cachedBefore);
    }

    return migrations;
  }

  private forgetProjectFiles(cache: TsxApi["require"]["cache"], cachedBefore: Set<string>): void {
    for (const file of Object.keys(cache)) {
      if (!cachedBefore.has(file) && !INSTALLED_PACKAGE.test(file)) {
        delete cache[file];
      }
    }
  }
}

interface MigrationExports {
  default?: MigrationExports | null;
  up?: Migration["up"];
  down?: Migration["down"];
}

interface TsxApi {
  require: {
    (id: string, fromFile: string): MigrationExports | null;
    cache: Record<string, unknown>;
  };
}

function loadMigrationModule(absolutePath: string, tsx: TsxApi): Migration {
  const exports = tsx.require(absolutePath, import.meta.url);
  const resolved = exports?.default === undefined ? exports : exports.default;
  const up = resolved?.up;
  const down = resolved?.down;

  if (typeof up !== "function" || (down !== undefined && typeof down !== "function")) {
    throw new Error(
      `Kysely migration "${absolutePath}" must export an \`up\` function (\`down\` is optional).`,
    );
  }

  return { up, down };
}

function loadTsx(): TsxApi {
  try {
    const tsx: TsxApi = createRequire(import.meta.url)("tsx/cjs/api");
    return tsx;
  } catch (cause) {
    throw new Error(
      'SafeQL could not load "tsx", which is required to run Kysely TypeScript migrations. ' +
        "Install it in your project (e.g. `npm i -D tsx`).",
      { cause },
    );
  }
}

async function loadForMigrations<T>(name: string, load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch (cause) {
    throw new Error(
      `SafeQL could not load "${name}". Install it in your project to run Kysely migrations.`,
      { cause },
    );
  }
}

function isKyselyMigrationModule(mod: unknown): mod is typeof import("kysely/migration") {
  return (
    typeof mod === "object" &&
    mod !== null &&
    "Migrator" in mod &&
    typeof mod.Migrator === "function"
  );
}
