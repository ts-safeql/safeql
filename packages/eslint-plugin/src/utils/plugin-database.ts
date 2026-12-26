import type { ResolvedDatabaseBuild } from "@ts-safeql/plugin-utils";
import { buildPluginFatalError } from "@ts-safeql/shared";
import type { Sql } from "postgres";
import { runWithFatalError } from "./fatal-worker-error";
import { type DatabaseBuild, THIS_PROCESS } from "./shadow-database";

type PluginDatabaseParams = Readonly<{
  build: ResolvedDatabaseBuild;
  context: Readonly<{ databaseUrl: string; projectDir: string }>;
}>;

export class PluginDatabase implements DatabaseBuild {
  readonly key: readonly unknown[];
  readonly version = THIS_PROCESS;

  constructor(private readonly params: PluginDatabaseParams) {
    const { pluginName, cacheKey } = params.build;
    this.key = [pluginName, cacheKey];
  }

  async isCurrent(): Promise<boolean> {
    return true;
  }

  async run(sql: Sql): Promise<null> {
    const { build, context } = this.params;
    const { builder, pluginName } = build;

    await runWithFatalError(
      () => builder.handler({ ...context, sql }),
      (error) => buildPluginFatalError({ plugin: pluginName, error }),
    );

    return null;
  }
}
