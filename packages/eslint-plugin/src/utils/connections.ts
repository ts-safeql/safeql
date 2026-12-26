import { connectDatabaseHost, PostgresDatabaseHost } from "@ts-safeql/engine";
import type {
  ConnectionDescriptor,
  EntityRequest,
  MigrationsConnection,
  PluginsConnection,
} from "../workers/check-sql.messages";
import { PluginManager, type ResolvedDatabaseBuild } from "@ts-safeql/plugin-utils";
import { buildDatabaseInitializationFatalError, buildPluginFatalError } from "@ts-safeql/shared";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { BuildFailures } from "./build-failures";
import { FatalWorkerError, runWithFatalError } from "./fatal-worker-error";
import { PluginMigrations, SqlMigrations } from "./migrations";
import { PluginDatabase } from "./plugin-database";
import { PluginSourcesReader } from "./plugin-sources";
import { buildShadowDatabaseUrl, ShadowDatabase } from "./shadow-database";
import type { SourceSnapshot } from "./source-snapshot";

export type Connection = Readonly<{
  host: PostgresDatabaseHost;
  pluginName?: string;
  isReplaced?: () => Promise<boolean>;
}>;

type ConnectionRequest = Readonly<{
  connection: ConnectionDescriptor;
  projectDir: string;
}>;

type ReopenReason = "outdated" | "replaced";

/** How to open a database, and the key that tells whether it is already open. */
type Opening = Readonly<{
  key: string;
  connect: (reason?: ReopenReason) => Promise<Connection>;
}>;

type BuildOpeningParams = Readonly<{
  request: ConnectionRequest;
  connection: PluginsConnection;
  build: ResolvedDatabaseBuild;
}>;

export class ConnectionOpener {
  private readonly plugins = new PluginManager();
  private readonly watcher: DirectoryWatcher;
  private readonly connections = new Map<string, Promise<Connection>>();
  private readonly outdated = new Set<string>();
  private readonly snapshots = new Map<string, SourceSnapshot | undefined>();
  private readonly failures = new BuildFailures();
  private readonly sources = new PluginSourcesReader();

  constructor(options?: Readonly<{ watchFolder?: typeof fs.watch }>) {
    this.watcher = new DirectoryWatcher(options?.watchFolder ?? fs.watch);
  }

  async open(request: ConnectionRequest): Promise<Connection> {
    const { connection, projectDir } = request;
    const { key, connect } = this.resolveOpening(request);

    if (connection.kind === "migrations" && connection.watchMode) {
      const directory = path.resolve(projectDir, connection.migrationsDir);
      this.watcher.watch({ key, directory, onChange: () => void this.outdated.add(key) });
    }

    const isWatchedBuild = connection.kind === "plugins" && connection.watchMode;

    if (isWatchedBuild && this.snapshots.get(key)?.hasChanged()) {
      this.outdated.add(key);
    }

    if (this.outdated.delete(key)) {
      return await this.openAgain(request, "outdated").catch((error: unknown) => {
        this.outdated.add(key);
        throw error;
      });
    }

    return await this.saveConnection(key, this.connections.get(key) ?? connect());
  }

  async run<T>(
    request: ConnectionRequest,
    work: (connection: Connection) => Promise<T>,
  ): Promise<T> {
    let connection = await this.open(request);

    for (let run = 1; run <= MAX_RUNS; run++) {
      const [outcome] = await Promise.allSettled([work(connection)]);
      const isReplaced = await connection.isReplaced?.();

      if (!isReplaced) {
        if (outcome.status === "rejected") {
          throw outcome.reason;
        }

        return outcome.value;
      }

      connection = await this.openAgain(request, "replaced");
    }

    const { pathname } = new URL(connection.host.key);

    const error = new Error(
      `other connections keep building "${pathname.slice(1)}" again. Give each its own databaseName`,
    );

    throw new FatalWorkerError(buildDatabaseInitializationFatalError(error));
  }

  async close(request: ConnectionRequest): Promise<void> {
    const key = this.findConnectionKey(request);

    if (request.connection.kind === "plugins") {
      this.plugins.evictPlugins([...request.connection.plugins], request.projectDir);
    }

    if (key !== undefined) {
      await this.closeConnection(key);
    }
  }

  async hasEntity({ entity, plugins, ...request }: EntityRequest): Promise<boolean> {
    const { connection, projectDir } = request;
    const entries = [...plugins];

    const { connected, build } = runWithPluginError("plugin-resolution", () => ({
      connected: this.plugins.resolveConnection(entries, projectDir),
      build: this.plugins.resolveDatabaseBuild(entries, projectDir),
    }));

    if (connection.kind === "plugins" && connected === undefined) {
      await this.open(request);
      return this.snapshots.get(this.resolveOpening(request).key)?.hasEntity(entity) ?? false;
    }

    const snapshot = build && (await this.sources.read(build, projectDir));
    return snapshot?.hasEntity(entity) ?? false;
  }

  private async openAgain(request: ConnectionRequest, reason: ReopenReason): Promise<Connection> {
    const { key, connect } = this.resolveOpening(request);
    const pending = this.closeConnection(key).then(() => connect(reason));
    return await this.saveConnection(key, pending);
  }

  private async saveConnection(key: string, pending: Promise<Connection>): Promise<Connection> {
    this.connections.set(key, pending);

    return await pending.catch((error: unknown) => {
      this.connections.delete(key);
      throw error;
    });
  }

  private async closeConnection(key: string): Promise<void> {
    const pending = this.connections.get(key);
    this.connections.delete(key);
    const connected = await pending?.catch(() => undefined);
    await connected?.host.close().catch(() => undefined);
  }

  private resolveOpening(request: ConnectionRequest): Opening {
    const { connection } = request;

    switch (connection.kind) {
      case "databaseUrl": {
        const { databaseUrl } = connection;

        return {
          key: buildConnectionKey(databaseUrl, request),
          connect: async () => ({ host: connectDatabaseHost({ databaseUrl }) }),
        };
      }
      case "plugins":
        return this.resolvePluginOpening(request, connection);
      case "migrations":
        return this.resolveMigrationsOpening(request, connection);
    }
  }

  private findConnectionKey(request: ConnectionRequest): string | undefined {
    const { connection, projectDir } = request;

    if (connection.kind !== "plugins") {
      return this.resolveOpening(request).key;
    }

    const entries = [...connection.plugins];
    const cached = this.plugins.getCachedConnection(entries, projectDir);

    if (cached !== undefined) {
      return buildConnectionKey(cached.cacheKey, request);
    }

    const build = this.plugins.getCachedDatabaseBuild(entries, projectDir);
    return build && buildConnectionKey(findPluginDatabase(connection, build).databaseUrl, request);
  }

  private resolvePluginOpening(request: ConnectionRequest, connection: PluginsConnection): Opening {
    const { projectDir } = request;
    const entries = [...connection.plugins];

    const resolved = runWithPluginError("plugin-resolution", () => {
      return this.plugins.resolveConnection(entries, projectDir);
    });

    if (resolved === undefined) {
      const build = runWithPluginError("plugin-resolution", () => {
        return this.plugins.resolveDatabaseBuild(entries, projectDir);
      });

      if (build !== undefined) {
        return this.resolveBuildOpening({ request, connection, build });
      }

      const error =
        "This connection has no database. Set `databaseUrl` or `migrationsDir`, or the option of your plugin that creates one.";

      throw new FatalWorkerError(buildPluginFatalError({ plugin: "plugin-resolution", error }));
    }

    const { pluginName, cacheKey } = resolved;

    const connect = async () => {
      const sql = await runWithFatalError(
        () => resolved.handler(),
        (error) => buildPluginFatalError({ plugin: pluginName, error }),
      );

      sql.options.prepare = false;
      return { host: new PostgresDatabaseHost({ key: cacheKey, sql }), pluginName };
    };

    return { key: buildConnectionKey(cacheKey, request), connect };
  }

  private resolveBuildOpening({ request, connection, build }: BuildOpeningParams): Opening {
    const { projectDir } = request;
    const { name, databaseUrl } = findPluginDatabase(connection, build);
    const key = buildConnectionKey(databaseUrl, request);

    const connect = async (reason?: ReopenReason) => {
      const database = new PluginDatabase({ build, context: { databaseUrl, projectDir } });
      const shadowDatabase = new ShadowDatabase({ connectionUrl: connection.connectionUrl, name });

      const connected = await this.failures.run({
        key,
        builder: build.builder,
        build: () => {
          return shadowDatabase.open(database, { acceptAnyVersion: reason === "replaced" });
        },
      });

      this.snapshots.set(key, database.getSnapshot());
      return connected;
    };

    return { key, connect };
  }

  private resolveMigrationsOpening(
    request: ConnectionRequest,
    connection: MigrationsConnection,
  ): Opening {
    const { projectDir } = request;
    const { connectionUrl, migrationsDir, plugins } = connection;

    const name =
      connection.databaseName ??
      buildShadowDatabaseName({ projectDir, migrationsDir, platform: process.platform });

    const databaseUrl = buildShadowDatabaseUrl(connectionUrl, name);
    const migrationsPath = path.resolve(projectDir, migrationsDir);

    const connect = async (reason?: ReopenReason) => {
      const migrate = this.resolvePluginMigrate(connection, projectDir);
      const context = { databaseUrl, migrationsDir: migrationsPath, projectDir };

      const build = migrate
        ? new PluginMigrations({ migrate, context, plugins, isOutdated: reason === "outdated" })
        : new SqlMigrations(migrationsPath);

      return await new ShadowDatabase({ connectionUrl, name }).open(build, {
        acceptAnyVersion: reason === "replaced",
      });
    };

    return { key: buildConnectionKey(databaseUrl, request), connect };
  }

  private resolvePluginMigrate(connection: MigrationsConnection, projectDir: string) {
    const entries = [...connection.plugins];

    const { migrate, build } = runWithPluginError("unknown", () => ({
      migrate: this.plugins.resolveMigrate(entries, projectDir),
      build: this.plugins.resolveDatabaseBuild(entries, projectDir),
    }));

    if (migrate === undefined && build !== undefined) {
      const error = "This plugin finds the migrations itself. Remove `migrationsDir`.";
      throw new FatalWorkerError(buildPluginFatalError({ plugin: build.pluginName, error }));
    }

    return migrate;
  }
}

const MAX_RUNS = 10;

type Watch = Readonly<{ key: string; directory: string; onChange: () => void }>;

type WatcherStart = Readonly<{
  key: string;
  folders: readonly string[];
  watchers: fs.FSWatcher[];
  onChange: () => void;
}>;

type FolderWatch = Readonly<{
  identity: string | null;
  layout: string | null;
  watchers: readonly fs.FSWatcher[];
  isChanged: boolean;
}>;

class DirectoryWatcher {
  private readonly watches = new Map<string, FolderWatch>();

  constructor(private readonly watchFolder: typeof fs.watch) {}

  watch({ key, directory, onChange }: Watch) {
    const current = this.watches.get(key);
    const identity = readFolderIdentity(directory);

    if (current?.identity === identity && !current.isChanged) {
      return;
    }

    const folders = identity === null ? [] : listWatchedFolders(directory);
    const layout = folders.join("\n");

    if (current?.identity === identity && current.layout === layout) {
      this.watches.set(key, { ...current, isChanged: false });
      return;
    }

    if (current !== undefined) {
      current.watchers.forEach((watcher) => watcher.close());
      onChange();
    }

    const watchers: fs.FSWatcher[] = [];
    this.watches.set(key, { identity, layout, watchers, isChanged: false });
    this.startWatchers({ key, folders, watchers, onChange });
  }

  private startWatchers({ key, folders, watchers, onChange }: WatcherStart) {
    const recordChange = (changes: Partial<FolderWatch>) => {
      const watch = this.watches.get(key);

      if (watch?.watchers === watchers) {
        this.watches.set(key, { ...watch, isChanged: true, ...changes });
        onChange();
      }
    };

    const stop = () => {
      watchers.forEach((watcher) => watcher.close());
      recordChange({ layout: null });
    };

    try {
      for (const folder of folders) {
        const watcher = this.watchFolder(folder, { recursive: true, persistent: false }, () => {
          recordChange({});
        });

        watchers.push(watcher.on("error", stop));
      }
    } catch {
      stop();
    }
  }
}

function readFolderIdentity(directory: string): string | null {
  const stats = fs.statSync(directory, { throwIfNoEntry: false });
  return stats?.isDirectory() ? `${stats.dev}:${stats.ino}` : null;
}

function listWatchedFolders(directory: string): string[] {
  const folder = fs.realpathSync(directory);
  return [folder, ...listLinkedFolders(folder, new Set([folder]))];
}

function listLinkedFolders(folder: string, seen: Set<string>): string[] {
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(folder, entry.name);

    if (entry.isDirectory()) {
      return listLinkedFolders(entryPath, seen);
    }

    const isLinkedFolder =
      entry.isSymbolicLink() && fs.statSync(entryPath, { throwIfNoEntry: false })?.isDirectory();

    const target = isLinkedFolder ? fs.realpathSync(entryPath) : null;

    if (target === null || seen.has(target)) {
      return [];
    }

    seen.add(target);
    return [target, ...listLinkedFolders(target, seen)];
  });
}

function buildConnectionKey(database: string, { connection }: ConnectionRequest): string {
  return JSON.stringify([connection.kind, database]);
}

function findPluginDatabase(connection: PluginsConnection, build: ResolvedDatabaseBuild) {
  const label = build.pluginName.replace(/^safeql-plugin-/, "");
  const name = connection.databaseName ?? buildDatabaseName(label, build.cacheKey);
  return { name, databaseUrl: buildShadowDatabaseUrl(connection.connectionUrl, name) };
}

type ShadowDatabaseNameOptions = {
  projectDir: string;
  migrationsDir: string;
  platform: NodeJS.Platform;
};

export function buildShadowDatabaseName(options: ShadowDatabaseNameOptions): string {
  const { projectDir, migrationsDir, platform } = options;
  const portableDir = projectDir.replaceAll("\\", "/");
  const hashedDir = platform === "win32" ? portableDir : projectDir;
  return buildDatabaseName(path.posix.basename(portableDir), `${hashedDir}\0${migrationsDir}`);
}

function buildDatabaseName(label: string, source: string): string {
  const hash = crypto.createHash("sha1").update(source).digest("hex");
  const name = label.replace(/[^a-zA-Z0-9]/g, "_").toLowerCase();
  const maxNameLength = 63 - "safeql__".length - 8;
  return `safeql_${name.slice(0, maxNameLength)}_${hash.slice(0, 8)}`;
}

function runWithPluginError<T>(plugin: string, work: () => T): T {
  try {
    return work();
  } catch (error) {
    throw new FatalWorkerError(buildPluginFatalError({ plugin, error }));
  }
}
