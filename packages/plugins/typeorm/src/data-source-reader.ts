import type * as TypeORM from "typeorm";
import type { ProjectModules } from "./project-modules";

type DataSourceReaderParams = { modules: ProjectModules; typeorm: typeof TypeORM; file: string };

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
    await this.modules.load([this.file, ...matchedFiles]);
    return this.pickOptions(await Promise.all(this.modules.listExports(this.file)));
  }

  private pickOptions(exports: readonly unknown[]): TypeORM.DataSourceOptions {
    const values = [...new Set(exports)];
    const dataSources = values.filter((value) => this.isDataSource(value));

    const found =
      dataSources.length > 0
        ? dataSources.map(({ options }) => options)
        : values.filter(isDataSourceOptions);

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
}

function isDataSourceOptions(value: unknown): value is TypeORM.DataSourceOptions {
  return (
    typeof value === "object" && value !== null && "type" in value && typeof value.type === "string"
  );
}
