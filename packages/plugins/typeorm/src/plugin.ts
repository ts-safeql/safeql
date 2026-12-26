import path from "path";
import { definePlugin, NODE_POSTGRES_TYPES } from "@ts-safeql/plugin-utils";
import { type BuildConfig, DatabaseBuildProcess } from "./build-process";
import { TypeormQueryReader } from "./typeorm-queries";

type TypeORMPluginConfig = {
  /**
   * The paths or globs of your migration files, as absolute paths or relative to the `package.json`
   * nearest the linted file.
   *
   * @example ["src/migrations/*.ts"]
   */
  migrations?: string[];
};

export default definePlugin({
  name: "typeorm",
  package: "@ts-safeql/plugin-typeorm",
  setup(config: TypeORMPluginConfig) {
    const createProcess = (projectDir: string) => {
      return new DatabaseBuildProcess({ config: toBuildConfig(config, projectDir), projectDir });
    };

    return {
      connectionDefaults: { overrides: { types: NODE_POSTGRES_TYPES } },
      buildDatabase: {
        cacheKey: (projectDir) => JSON.stringify(toBuildConfig(config, projectDir)),
        handler: ({ databaseUrl, projectDir }) => createProcess(projectDir).build(databaseUrl),
      },
      onTarget: ({ node, context }) => new TypeormQueryReader(context.types).matchTag(node),
      onWrapper: ({ node, context }) => new TypeormQueryReader(context.types).matchWrapper(node),
      onExpression: ({ node, context }) => {
        return new TypeormQueryReader(context.types).matchValue({ node, context });
      },
      queryNodeKinds: [{ kind: "CallExpression", callee: { property: { nameIn: ["query"] } } }],
      resolveQuery: (context) => new TypeormQueryReader(context.types).resolveCall(context),
    };
  },
});

function toBuildConfig({ migrations }: TypeORMPluginConfig, projectDir: string): BuildConfig {
  return { migrations: migrations?.map((pattern) => path.resolve(projectDir, pattern)) };
}
