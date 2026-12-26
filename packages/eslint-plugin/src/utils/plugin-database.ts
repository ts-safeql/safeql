import type { ResolvedDatabaseBuild } from "@ts-safeql/plugin-utils";
import { buildPluginFatalError } from "@ts-safeql/shared";
import type { Sql } from "postgres";
import { runWithFatalError } from "./fatal-worker-error";
import type { DatabaseBuild } from "./shadow-database";

type PluginDatabaseParams = Readonly<{
  build: ResolvedDatabaseBuild;
  context: Readonly<{ databaseUrl: string; projectDir: string }>;
}>;

export class PluginDatabase implements DatabaseBuild {
  constructor(private readonly params: PluginDatabaseParams) {}

  async run(sql: Sql): Promise<void> {
    const { build, context } = this.params;
    const { builder, pluginName } = build;

    await runWithFatalError(
      () => builder.handler({ ...context, sql }),
      (error) => buildPluginFatalError({ plugin: pluginName, error }),
    );
  }
}
