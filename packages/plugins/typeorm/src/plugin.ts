import path from "path";
import { type DatabaseBuilder, definePlugin, NODE_POSTGRES_TYPES } from "@ts-safeql/plugin-utils";
import { version } from "../package.json";
import { type BuildConfig, DatabaseBuildProcess, hasEntity, listFiles } from "./build-process";
import { DatabaseChooser } from "./database-chooser";
import { TypeormQueryReader } from "./typeorm-queries";

type TypeORMPluginConfig = {
  /**
   * The file that exports your TypeORM `DataSource`, as an absolute path or relative to the
   * `package.json` nearest the linted file.
   *
   * @example "src/data-source.ts"
   */
  dataSource?: string;

  /**
   * The paths or globs of your migration files, in place of the `migrations` of the data source, or
   * without a `dataSource`.
   *
   * @example ["src/migrations/*.ts"]
   */
  migrations?: string[];

  /** The schema TypeORM uses, in place of the `schema` of the data source. */
  schema?: string;

  /** The name of TypeORM's metadata table, in place of the `metadataTableName` of the data source. */
  metadataTableName?: string;

  /** The name of the table TypeORM records migrations in, in place of the `migrationsTableName` of the data source. */
  migrationsTableName?: string;

  /**
   * The words your code uses for this database when you list several, such as `billing` in
   * `@InjectDataSource("billing")` or `readOnlyBillingDb`.
   *
   * @example ["billing"]
   */
  names?: string[];
};

export default definePlugin({
  name: "typeorm",
  package: "@ts-safeql/plugin-typeorm",
  setup(config: TypeORMPluginConfig) {
    return {
      connectionDefaults: { overrides: { types: NODE_POSTGRES_TYPES } },
      buildDatabase: createDatabaseBuilder(config),
      onTarget: ({ node, context }) => new TypeormQueryReader(context.types).matchTag(node),
      onWrapper: ({ node, context }) => new TypeormQueryReader(context.types).matchWrapper(node),
      onExpression: ({ node, context }) => {
        return new TypeormQueryReader(context.types).matchValue({ node, context });
      },
      queryNodeKinds: [{ kind: "CallExpression", callee: { property: { nameIn: ["query"] } } }],
      resolveQuery: (context) => new TypeormQueryReader(context.types).resolveCall(context),
    };
  },
  chooseConnection: (params) => new DatabaseChooser(params.connections).choose(params),
});

function createDatabaseBuilder(config: TypeORMPluginConfig): DatabaseBuilder | undefined {
  if (config.dataSource === undefined && config.migrations === undefined) {
    return undefined;
  }

  const createProcess = (projectDir: string) => {
    return new DatabaseBuildProcess({ config: toBuildConfig(config, projectDir), projectDir });
  };

  return {
    version,
    cacheKey: (projectDir) => JSON.stringify(toBuildConfig(config, projectDir)),
    handler: ({ databaseUrl, projectDir }) => createProcess(projectDir).build(databaseUrl),
    readSources: config.dataSource
      ? (projectDir) => createProcess(projectDir).readSources()
      : undefined,
    listFiles,
    hasEntity,
  };
}

function toBuildConfig(config: TypeORMPluginConfig, projectDir: string): BuildConfig {
  const { dataSource, migrations, schema, metadataTableName, migrationsTableName } = config;

  return {
    dataSource: dataSource && path.resolve(projectDir, dataSource),
    migrations: migrations?.map((pattern) => path.resolve(projectDir, pattern)),
    schema,
    metadataTableName,
    migrationsTableName,
  };
}
