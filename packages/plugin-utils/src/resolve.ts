import { createRequire } from "module";
import path from "path";
import type { DatabaseBuilder, MigrateContext, PluginDescriptor, SafeQLPlugin } from "./index";
import type { Sql } from "postgres";

export type ResolvedConnection = {
  pluginName: string;
  cacheKey: string;
  handler: () => Promise<Sql>;
};

export type ResolvedMigrate = {
  pluginName: string;
  handler: (context: MigrateContext) => Promise<void>;
};

export type ResolvedDatabaseBuild = {
  pluginName: string;
  cacheKey: string;
  builder: DatabaseBuilder;
};

export class PluginManager {
  private readonly pluginCache = new Map<string, SafeQLPlugin>();

  resolveConnection(
    descriptors: PluginDescriptor[],
    projectDir: string,
  ): ResolvedConnection | undefined {
    return this.pickLastConnection(this.resolvePluginsSync(descriptors, projectDir));
  }

  getCachedConnection(
    descriptors: PluginDescriptor[],
    projectDir: string,
  ): ResolvedConnection | undefined {
    return this.pickLastConnection(this.listCachedPlugins(descriptors, projectDir));
  }

  resolveDatabaseBuild(
    descriptors: PluginDescriptor[],
    projectDir: string,
  ): ResolvedDatabaseBuild | undefined {
    const plugins = this.resolvePluginsSync(descriptors, projectDir);
    return this.pickLastDatabaseBuild(plugins, projectDir);
  }

  getCachedDatabaseBuild(
    descriptors: PluginDescriptor[],
    projectDir: string,
  ): ResolvedDatabaseBuild | undefined {
    const plugins = this.listCachedPlugins(descriptors, projectDir);
    return this.pickLastDatabaseBuild(plugins, projectDir);
  }

  resolveMigrate(descriptors: PluginDescriptor[], projectDir: string): ResolvedMigrate | undefined {
    return this.pickLastMigrate(this.resolvePluginsSync(descriptors, projectDir));
  }

  resolvePluginsSync(descriptors: PluginDescriptor[], projectDir: string): SafeQLPlugin[] {
    return descriptors.map((d) => this.resolveOneSync(d, projectDir));
  }

  evictPlugins(descriptors: PluginDescriptor[], projectDir: string): void {
    for (const descriptor of descriptors) {
      this.pluginCache.delete(this.getCacheKey(descriptor, projectDir));
    }
  }

  private listCachedPlugins(descriptors: PluginDescriptor[], projectDir: string): SafeQLPlugin[] {
    return descriptors
      .map((d) => this.pluginCache.get(this.getCacheKey(d, projectDir)))
      .filter((p): p is SafeQLPlugin => p !== undefined);
  }

  private pickLastConnection(plugins: SafeQLPlugin[]): ResolvedConnection | undefined {
    let result: ResolvedConnection | undefined;

    for (const plugin of plugins) {
      if (plugin.createConnection) {
        result = {
          pluginName: plugin.name,
          cacheKey: plugin.createConnection.cacheKey,
          handler: plugin.createConnection.handler,
        };
      }
    }

    return result;
  }

  private pickLastMigrate(plugins: SafeQLPlugin[]): ResolvedMigrate | undefined {
    let result: ResolvedMigrate | undefined;

    for (const plugin of plugins) {
      if (plugin.migrate) {
        result = { pluginName: plugin.name, handler: plugin.migrate.bind(plugin) };
      }
    }

    return result;
  }

  private pickLastDatabaseBuild(
    plugins: SafeQLPlugin[],
    projectDir: string,
  ): ResolvedDatabaseBuild | undefined {
    const plugin = plugins.findLast(({ buildDatabase }) => buildDatabase !== undefined);

    if (plugin?.buildDatabase === undefined) {
      return undefined;
    }

    const { name, buildDatabase } = plugin;

    return {
      pluginName: name,
      cacheKey: buildDatabase.cacheKey(projectDir),
      builder: buildDatabase,
    };
  }

  private getCacheKey(descriptor: PluginDescriptor, projectDir: string): string {
    return `${getResolvedPackageKey(descriptor.package, projectDir)}:${stableStringify(
      descriptor.config ?? {},
    )}`;
  }

  private resolveOneSync(descriptor: PluginDescriptor, projectDir: string): SafeQLPlugin {
    const key = this.getCacheKey(descriptor, projectDir);
    const cached = this.pluginCache.get(key);
    if (cached) return cached;

    const mod = this.loadModuleSync(descriptor.package, projectDir);

    const plugin = this.extractPlugin(descriptor, mod);
    this.pluginCache.set(key, plugin);
    return plugin;
  }

  private loadModuleSync(packageName: string, projectDir: string): unknown {
    const projectRequire = createRequire(path.resolve(projectDir, "package.json"));

    try {
      if (isLocalPath(packageName)) {
        const pluginPath = path.resolve(projectDir, packageName);
        const tsx = createRequire(import.meta.url)(`tsx/cjs/api`);
        return tsx.require(pluginPath, import.meta.url);
      }

      return projectRequire(packageName);
    } catch (cause) {
      throw new Error(`SafeQL plugin "${packageName}" could not be loaded. Is it installed?`, {
        cause,
      });
    }
  }

  private extractPlugin(descriptor: PluginDescriptor, mod: unknown): SafeQLPlugin {
    const factory = getFactory(mod);

    if (!factory) {
      throw new Error(
        `SafeQL plugin "${descriptor.package}" must default-export a definePlugin() result. See @ts-safeql/plugin-utils.`,
      );
    }

    const plugin = factory(descriptor.config ?? {});

    if (!isPluginShaped(plugin)) {
      throw new Error(
        `SafeQL plugin "${descriptor.package}" factory must return an object with at least a "name" property.`,
      );
    }

    return plugin;
  }
}

type PluginFactory = (config: Record<string, unknown>) => unknown;

function isPluginShaped(value: unknown): value is SafeQLPlugin {
  return (
    typeof value === "object" && value !== null && typeof (value as SafeQLPlugin).name === "string"
  );
}

function prop(obj: unknown, key: string): unknown {
  if ((typeof obj === "object" || typeof obj === "function") && obj !== null && key in obj) {
    return (obj as Record<string, unknown>)[key];
  }
  return undefined;
}

function getFactory(mod: unknown): PluginFactory | undefined {
  const definePluginExport = prop(mod, "default");
  const cjsDoubleWrappedExport = prop(definePluginExport, "default");

  return [definePluginExport, cjsDoubleWrappedExport, mod]
    .map((candidate) => prop(candidate, "factory"))
    .find(isPluginFactory);
}

function isPluginFactory(value: unknown): value is PluginFactory {
  return typeof value === "function";
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }

  const entries = Object.entries(value)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`);
  return `{${entries.join(",")}}`;
}

function isLocalPath(packageName: string): boolean {
  return packageName.startsWith(".") || path.isAbsolute(packageName);
}

function getResolvedPackageKey(packageName: string, projectDir: string): string {
  return isLocalPath(packageName) ? path.resolve(projectDir, packageName) : packageName;
}
