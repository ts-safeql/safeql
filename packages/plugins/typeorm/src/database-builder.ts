import { quoteIdentifier } from "@ts-safeql/plugin-utils";
import { createRequire } from "module";
import path from "path";
import type * as TypeORM from "typeorm";
import type { BuildJob } from "./build-process";
import { describeError } from "./errors";
import { type MigrationClass, MigrationLoader } from "./migration-loader";
import { findMissingExtension } from "./missing-extension";
import { ProjectModules } from "./project-modules";

type ConnectParams = { url: string; migrations: MigrationClass[] };

export class DatabaseBuilder {
  private readonly job: BuildJob;
  private readonly modules = new ProjectModules();
  private readonly typeorm: typeof TypeORM;

  constructor(job: BuildJob) {
    this.job = job;
    this.typeorm = loadTypeorm(process.cwd());
  }

  async build(): Promise<void> {
    const { databaseUrl, matchedFiles } = this.job;
    await this.modules.load(matchedFiles);
    await this.runMigrations(databaseUrl);
  }

  private async runMigrations(url: string): Promise<void> {
    const migrations = new MigrationLoader(this.modules).load(this.job.config.migrations ?? []);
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
    return await new this.typeorm.DataSource({ ...params, type: "postgres" }).initialize();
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
