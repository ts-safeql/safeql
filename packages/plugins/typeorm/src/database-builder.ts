import { quoteIdentifier } from "@ts-safeql/plugin-utils";
import { createRequire } from "module";
import path from "path";
import type * as TypeORM from "typeorm";
import type { BuildJob, BuildSources } from "./build-process";
import { DataSourceReader } from "./data-source-reader";
import { describeError } from "./errors";
import { type MigrationClass, MigrationLoader } from "./migration-loader";
import { findMissingExtension } from "./missing-extension";
import { ProjectModules } from "./project-modules";

type ProjectOptions = Readonly<{
  migrations: readonly unknown[];
  schema?: string;
  metadataTableName?: string;
  migrationsTableName?: string;
}>;

type ConnectParams = { url: string; migrations: MigrationClass[] };

export class DatabaseBuilder {
  private readonly job: BuildJob;
  private readonly modules: ProjectModules;
  private readonly typeorm: typeof TypeORM;
  private options: ProjectOptions = { migrations: [] };

  constructor(job: BuildJob) {
    const { dataSource } = job.config;
    const folder = dataSource ? path.dirname(dataSource) : process.cwd();

    this.job = job;
    this.modules = new ProjectModules(folder);
    this.typeorm = loadTypeorm(folder);
  }

  async build(): Promise<BuildSources> {
    const { databaseUrl } = this.job;
    this.options = await this.readOptions();

    if (databaseUrl !== undefined) {
      await this.runMigrations(databaseUrl);
    }

    return { patterns: this.options.migrations.filter((source) => typeof source === "string") };
  }

  private async readOptions(): Promise<ProjectOptions> {
    const { config, matchedFiles } = this.job;
    const { dataSource, migrations, ...ownOptions } = config;

    if (dataSource === undefined) {
      await this.modules.load(matchedFiles);
      return { ...ownOptions, migrations: migrations ?? [] };
    }

    const { modules, typeorm } = this;
    const reader = new DataSourceReader({ modules, typeorm, file: dataSource });
    const options = await reader.read(matchedFiles);

    return {
      schema: "schema" in options ? options.schema : undefined,
      metadataTableName: options.metadataTableName,
      migrationsTableName: options.migrationsTableName,
      ...ownOptions,
      migrations: migrations ?? resolvePatterns(options.migrations),
    };
  }

  private async runMigrations(url: string): Promise<void> {
    const migrations = new MigrationLoader(this.modules).load(this.options.migrations);
    const dataSource = await this.connect({ url, migrations });
    const queryRunner = dataSource.createQueryRunner();
    await queryRunner.query(buildSetupSql(dataSource));

    const executor = new this.typeorm.MigrationExecutor(dataSource, queryRunner);
    executor.transaction = "each";

    try {
      await this.runPending(executor, queryRunner);
    } catch (error) {
      const [failed] = await executor.getPendingMigrations().catch(() => []);
      const where = failed ? ` (in "${failed.name}")` : "";
      const message = `TypeORM migration failed${where}: ${describeError(error)}`;
      throw new Error(message, { cause: error });
    }
  }

  private async runPending(
    executor: TypeORM.MigrationExecutor,
    queryRunner: TypeORM.QueryRunner,
  ): Promise<void> {
    try {
      await executor.executePendingMigrations();
    } catch (error) {
      const extension = findMissingExtension(error);

      if (extension === undefined) {
        throw error;
      }

      await queryRunner
        .query(`CREATE EXTENSION ${quoteIdentifier(extension)}`)
        .catch(() => Promise.reject(error));

      await this.runPending(executor, queryRunner);
    }
  }

  private async connect(params: ConnectParams): Promise<TypeORM.DataSource> {
    const dataSource = new this.typeorm.DataSource({
      ...this.options,
      ...params,
      type: "postgres",
    });

    return await dataSource.initialize();
  }
}

function loadTypeorm(folder: string): typeof TypeORM {
  try {
    return createRequire(path.join(folder, "package.json"))("typeorm");
  } catch (cause) {
    throw new Error(`SafeQL needs the "typeorm" of your project, in "${folder}" or above it`, {
      cause,
    });
  }
}

function resolvePatterns(list: object | undefined): unknown[] {
  return Object.values(list ?? []).map((source: unknown) => {
    return typeof source === "string" ? path.resolve(source) : source;
  });
}

function buildSetupSql({ driver, metadataTableName }: TypeORM.DataSource): string {
  const schema = quoteIdentifier(driver.schema ?? "public");

  return `
    CREATE SCHEMA IF NOT EXISTS ${schema};
    CREATE TABLE IF NOT EXISTS ${schema}.${quoteIdentifier(metadataTableName)} (
      "type" VARCHAR NOT NULL,
      "database" VARCHAR,
      "schema" VARCHAR,
      "table" VARCHAR,
      "name" VARCHAR,
      "value" TEXT
    );
  `;
}
