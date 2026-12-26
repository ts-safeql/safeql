import { quoteIdentifier } from "@ts-safeql/plugin-utils";
import { createRequire } from "module";
import path from "path";
import type * as TypeORM from "typeorm";
import type { BuildJob, BuildSources } from "./build-process";
import { DataSourceReader } from "./data-source-reader";
import { describeError } from "./errors";
import { type MigrationClass, MigrationLoader } from "./migration-loader";
import { findMissingExtension } from "./missing-extension";
import { OfflineProject } from "./offline-project";
import { listSourceFiles } from "./project-files";
import { ProjectModules } from "./project-modules";

type Entity = (new () => object) | TypeORM.EntitySchema;

type ProjectOptions = Readonly<{
  migrations: readonly unknown[];
  entities: readonly unknown[];
  entityPrefix?: string;
  namingStrategy?: TypeORM.NamingStrategyInterface;
  schema?: string;
  metadataTableName?: string;
  migrationsTableName?: string;
}>;

type ConnectParams = { url: string; migrations: MigrationClass[]; entities: Entity[] };

export class DatabaseBuilder {
  private readonly job: BuildJob;
  private readonly modules: ProjectModules;
  private readonly typeorm: typeof TypeORM;
  private readonly project: OfflineProject;
  private readonly entityProblems: string[] = [];
  private options: ProjectOptions = { migrations: [], entities: [] };

  constructor(job: BuildJob) {
    const { dataSource } = job.config;
    const folder = dataSource ? path.dirname(dataSource) : process.cwd();

    this.job = job;
    this.modules = new ProjectModules(folder);
    this.modules.addPackage("typeorm", folder);
    this.typeorm = loadTypeorm(folder);
    this.project = new OfflineProject(this.typeorm);
  }

  async build(): Promise<BuildSources> {
    const { databaseUrl } = this.job;
    this.options = await this.readOptions();

    if (databaseUrl !== undefined) {
      await this.runMigrations(databaseUrl);
    }

    return this.describeSources();
  }

  describeSources(): BuildSources {
    const { migrations, entities } = this.options;

    return {
      files: this.modules.listUsedFiles(),
      patterns: [...migrations, ...entities].filter((source) => typeof source === "string"),
      entityNames: entities
        .filter((entity) => typeof entity === "function")
        .map(({ name }) => name),
    };
  }

  private async readOptions(): Promise<ProjectOptions> {
    const { config, matchedFiles } = this.job;
    const { dataSource, migrations, ...ownOptions } = config;

    if (dataSource === undefined) {
      await this.modules.load(matchedFiles);
      return { ...ownOptions, migrations: migrations ?? [], entities: [] };
    }

    const { modules, typeorm } = this;
    const reader = new DataSourceReader({ modules, typeorm, file: dataSource });
    const options = await reader.read(matchedFiles);

    return {
      entityPrefix: options.entityPrefix,
      namingStrategy: options.namingStrategy,
      schema: "schema" in options ? options.schema : undefined,
      metadataTableName: options.metadataTableName,
      migrationsTableName: options.migrationsTableName,
      ...ownOptions,
      migrations: migrations ?? resolvePatterns(options.migrations),
      entities: resolvePatterns(options.entities),
    };
  }

  private async runMigrations(url: string): Promise<void> {
    const migrations = new MigrationLoader(this.modules).load(this.options.migrations);
    const dataSource = await this.connect({ url, migrations, entities: this.listEntities() });
    const queryRunner = dataSource.createQueryRunner();
    await queryRunner.query(buildSetupSql(dataSource));

    const executor = new this.typeorm.MigrationExecutor(dataSource, queryRunner);
    executor.transaction = "each";

    try {
      await this.runPending(executor, queryRunner);
    } catch (error) {
      const [failed] = await executor.getPendingMigrations().catch(() => []);
      const where = failed ? ` (in "${failed.name}")` : "";
      const isEntityMissing = error instanceof this.typeorm.EntityMetadataNotFoundError;
      const reasons = [describeError(error), ...(isEntityMissing ? this.entityProblems : [])];
      throw new Error(`TypeORM migration failed${where}: ${reasons.join(" ")}`, { cause: error });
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

    try {
      await this.project.connect(dataSource);
      return dataSource;
    } catch (error) {
      if (params.entities.length === 0) {
        throw error;
      }

      this.entityProblems.push(`TypeORM can't read your entities: ${describeError(error)}`);
      return await this.connect({ ...params, entities: [] });
    }
  }

  private listEntities(): Entity[] {
    return this.options.entities
      .flatMap((source) => (typeof source === "string" ? this.listExports(source) : [source]))
      .filter((value) => this.isEntity(value));
  }

  private listExports(pattern: string): unknown[] {
    const files = listSourceFiles(pattern);

    if (files.length === 0) {
      this.entityProblems.push(`No entity file matches "${pattern}".`);
    }

    return files.flatMap((file) => this.modules.listExports(file));
  }

  private isEntity(value: unknown): value is Entity {
    return typeof value === "function" || this.typeorm.InstanceChecker.isEntitySchema(value);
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
