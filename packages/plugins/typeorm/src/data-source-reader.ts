import { setTimeout as wait } from "timers/promises";
import type * as TypeORM from "typeorm";
import { buildDataSourceError, describeError } from "./errors";
import type { ProjectModules } from "./project-modules";

type DataSourceReaderParams = { modules: ProjectModules; typeorm: typeof TypeORM; file: string };

type ExportedValues = readonly PromiseSettledResult<unknown>[];

export class DataSourceReader {
  private readonly modules: ProjectModules;
  private readonly typeorm: typeof TypeORM;
  private readonly file: string;

  constructor({ modules, typeorm, file }: DataSourceReaderParams) {
    this.modules = modules;
    this.typeorm = typeorm;
    this.file = file;
  }

  async read(matchedFiles: readonly string[]): Promise<TypeORM.DataSourceOptions> {
    return this.pickOptions(await Promise.race([this.run(matchedFiles), this.waitForLimit()]));
  }

  private async run(matchedFiles: readonly string[]): Promise<ExportedValues> {
    try {
      await this.modules.load([this.file, ...matchedFiles]);
    } catch (error) {
      throw matchedFiles.length > 0
        ? new Error(`SafeQL couldn't run the files "${this.file}" lists: ${describeError(error)}`)
        : this.buildError(describeError(error));
    }

    return await Promise.allSettled(this.modules.listExports(this.file));
  }

  private async waitForLimit(): Promise<never> {
    await wait(30_000);
    throw this.buildError("it was still waiting for something after 30 seconds");
  }

  private pickOptions(exports: ExportedValues): TypeORM.DataSourceOptions {
    const failure = exports.find((each) => each.status === "rejected");
    const fulfilled = exports.filter((each) => each.status === "fulfilled");
    const values = [...new Set(fulfilled.map(({ value }) => value))];
    const dataSources = values.filter((value) => this.isDataSource(value));

    const found =
      dataSources.length > 0
        ? dataSources.map(({ options }) => options)
        : values.filter(isDataSourceOptions);

    if (found.length === 0 && failure !== undefined) {
      throw this.buildError(describeError(failure.reason));
    }

    if (found.length !== 1) {
      throw new Error(
        `"${this.file}" exports ${found.length} TypeORM data sources. Point \`dataSource\` at a file that exports one, or its options.`,
      );
    }

    const [options] = found;
    return options;
  }

  private isDataSource(value: unknown): value is TypeORM.DataSource {
    return this.typeorm.InstanceChecker.isDataSource(value);
  }

  private buildError(reason: string): Error {
    return buildDataSourceError({ file: this.file, reason });
  }
}

function isDataSourceOptions(value: unknown): value is TypeORM.DataSourceOptions {
  return (
    typeof value === "object" && value !== null && "type" in value && typeof value.type === "string"
  );
}
