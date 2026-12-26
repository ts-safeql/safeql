import type { ResolvedDatabaseBuild } from "@ts-safeql/plugin-utils";
import { buildPluginFatalError } from "@ts-safeql/shared";
import { BuildFailures } from "./build-failures";
import { runWithFatalError } from "./fatal-worker-error";
import { SourceSnapshot } from "./source-snapshot";

export class PluginSourcesReader {
  private readonly snapshots = new Map<string, SourceSnapshot>();
  private readonly failures = new BuildFailures();

  async read(
    build: ResolvedDatabaseBuild,
    projectDir: string,
  ): Promise<SourceSnapshot | undefined> {
    const { cacheKey, pluginName, builder } = build;
    const readSources = builder.readSources?.bind(builder);
    const known = this.snapshots.get(cacheKey);

    if (readSources === undefined || (known !== undefined && !known.hasChanged())) {
      return known;
    }

    const snapshot = await this.failures.run({
      key: cacheKey,
      builder,
      build: () => {
        return runWithFatalError(
          () => SourceSnapshot.create(builder, () => readSources(projectDir)),
          (error) => buildPluginFatalError({ plugin: pluginName, error }),
        );
      },
    });

    this.snapshots.set(cacheKey, snapshot);
    return snapshot;
  }
}
