import type { ResolvedDatabaseBuild } from "@ts-safeql/plugin-utils";
import { buildPluginFatalError } from "@ts-safeql/shared";
import type { Sql } from "postgres";
import z from "zod";
import { runWithFatalError } from "./fatal-worker-error";
import { type DatabaseBuild, THIS_PROCESS } from "./shadow-database";
import { SourceSnapshot } from "./source-snapshot";

const storedSourcesSchema = z.object({ hash: z.string(), sources: z.unknown() });

type PluginDatabaseParams = Readonly<{
  build: ResolvedDatabaseBuild;
  context: Readonly<{ databaseUrl: string; projectDir: string }>;
}>;

export class PluginDatabase implements DatabaseBuild {
  readonly key: readonly unknown[];
  readonly version: string;
  private snapshot: SourceSnapshot | undefined;

  constructor(private readonly params: PluginDatabaseParams) {
    const { pluginName, cacheKey, builder } = params.build;
    this.key = [pluginName, cacheKey];
    this.version = builder.version ?? THIS_PROCESS;
  }

  getSnapshot(): SourceSnapshot | undefined {
    return this.snapshot;
  }

  async isCurrent(stored: unknown): Promise<boolean> {
    const { builder } = this.params.build;

    try {
      const { hash, sources } = storedSourcesSchema.parse(stored);
      this.snapshot = new SourceSnapshot({ builder, sources, startedAt: Date.now() });
      return hash === this.snapshot.hashFiles();
    } catch {
      return false;
    }
  }

  async run(sql: Sql): Promise<unknown> {
    const { build, context } = this.params;
    const { builder, pluginName } = build;

    this.snapshot = await runWithFatalError(
      () => SourceSnapshot.create(builder, () => builder.handler({ ...context, sql })),
      (error) => buildPluginFatalError({ plugin: pluginName, error }),
    );

    const stored = { hash: this.snapshot.hashFiles(), sources: this.snapshot.sources };
    return this.snapshot.hasChanged() ? undefined : stored;
  }
}
