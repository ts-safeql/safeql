import { connectDatabaseHost, PostgresDatabaseHost } from "@ts-safeql/engine";
import type { FatalError, WorkerRequest } from "../workers/check-sql.messages";
import type { MigrateContext } from "@ts-safeql/plugin-utils";
import { PluginManager } from "@ts-safeql/plugin-utils";
import {
  buildDatabaseInitializationFatalError,
  buildMigrationFatalError,
  buildMigrationsPathFatalError,
  buildPluginFatalError,
} from "@ts-safeql/shared";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import postgres, { type Sql } from "postgres";

export type Connection = Readonly<{
  host: PostgresDatabaseHost;
  pluginName?: string;
}>;

type PluginsConnection = Extract<WorkerRequest["connection"], { kind: "plugins" }>;
type MigrationsConnection = Extract<WorkerRequest["connection"], { kind: "migrations" }>;

type MigrationsTarget = Readonly<{
  connectionUrl: string;
  database: string;
  databaseUrl: string;
  migrationsPath: string;
  projectDir: string;
}>;

type PluginMigrate = ReturnType<PluginManager["resolveMigrate"]>;

type PluginDatabase = NonNullable<ReturnType<PluginManager["resolveShadowDatabase"]>>;

type PluginDatabaseParams = {
  request: WorkerRequest;
  connection: MigrationsConnection;
  pluginDatabase: PluginDatabase;
};

type OpenPluginDatabaseParams = PluginDatabaseParams & {
  migrationsPath: string;
  pluginMigrate: PluginMigrate;
};

/** How to open a database, and the key that tells whether it is already open. */
type Opening = Readonly<{ key: string; connect: () => Promise<Connection> }>;

export class ConnectionOpener {
  private readonly plugins = new PluginManager();
  private readonly watcher: DirectoryWatcher;
  private readonly connections = new Map<string, Promise<Connection>>();
  private readonly outdated = new Set<string>();

  constructor(options?: Readonly<{ watchFolder?: typeof fs.watch }>) {
    this.watcher = new DirectoryWatcher(options?.watchFolder ?? fs.watch);
  }

  async open(request: WorkerRequest): Promise<Connection> {
    const { connection, projectDir } = request;
    const { key, connect } = this.resolveOpening(request);

    if (connection.kind === "migrations" && connection.watchMode) {
      const directory = path.join(projectDir, connection.migrationsDir);
      this.watcher.watch({ key, directory, onChange: () => void this.outdated.add(key) });
    }

    if (this.outdated.delete(key)) {
      this.connections.set(key, this.closeConnection(key).then(connect));
    }

    const pending = this.connections.get(key) ?? connect();
    this.connections.set(key, pending);

    return await pending.catch((error: unknown) => {
      this.connections.delete(key);
      throw error;
    });
  }

  async close(request: WorkerRequest): Promise<void> {
    const key = this.findConnectionKey(request);

    if (request.connection.kind === "plugins") {
      this.plugins.evictPlugins([...request.connection.plugins], request.projectDir);
    }

    if (key !== undefined) {
      await this.closeConnection(key);
    }
  }

  private async closeConnection(key: string): Promise<void> {
    const pending = this.connections.get(key);
    this.connections.delete(key);
    const connected = await pending?.catch(() => undefined);
    await connected?.host.close().catch(() => undefined);
  }

  private resolveOpening(request: WorkerRequest): Opening {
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
      case "migrations": {
        const pluginDatabase = runWithPluginError("unknown", () => {
          return this.plugins.resolveShadowDatabase([...connection.plugins], request.projectDir);
        });

        return pluginDatabase === undefined
          ? this.resolveMigrationsOpening(request, connection)
          : this.resolvePluginDatabaseOpening({ request, connection, pluginDatabase });
      }
    }
  }

  private findConnectionKey(request: WorkerRequest): string | undefined {
    const { connection, projectDir } = request;

    if (connection.kind === "databaseUrl") {
      return this.resolveOpening(request).key;
    }

    const plugins = [...connection.plugins];

    if (connection.kind === "plugins") {
      const cached = this.plugins.getCachedConnection(plugins, projectDir);
      return cached && buildConnectionKey(cached.cacheKey, request);
    }

    const pluginDatabase = this.plugins.getCachedShadowDatabase(plugins, projectDir);

    return pluginDatabase === undefined
      ? this.resolveMigrationsOpening(request, connection).key
      : this.resolvePluginDatabaseOpening({ request, connection, pluginDatabase }).key;
  }

  private resolvePluginOpening(request: WorkerRequest, connection: PluginsConnection): Opening {
    const { projectDir } = request;
    const entries = [...connection.plugins];

    const resolved = runWithPluginError("plugin-resolution", () => {
      return this.plugins.resolveConnection(entries, projectDir);
    });

    if (resolved === undefined) {
      const error = "None of the loaded SafeQL plugins provide a createConnection hook.";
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

  private resolveMigrationsOpening(
    request: WorkerRequest,
    connection: MigrationsConnection,
  ): Opening {
    const { projectDir } = request;
    const { connectionUrl, migrationsDir } = connection;

    const database =
      connection.databaseName ??
      buildShadowDatabaseName({ projectDir, migrationsDir, platform: process.platform });

    const databaseUrl = buildMigrationsDatabaseUrl(connectionUrl, database);
    const migrationsPath = path.join(projectDir, migrationsDir);

    const connect = async () => {
      const pluginMigrate = runWithPluginError("unknown", () => {
        return this.plugins.resolveMigrate([...connection.plugins], projectDir);
      });

      const target = { connectionUrl, database, databaseUrl, migrationsPath, projectDir };
      await this.buildDatabase(target, pluginMigrate);

      const sql = connectToMigrations(databaseUrl);
      const hostOptions = { key: databaseUrl, sql, checkCatalogChanges: false };
      return { host: new PostgresDatabaseHost(hostOptions) };
    };

    return { key: buildConnectionKey(databaseUrl, request), connect };
  }

  private resolvePluginDatabaseOpening(params: PluginDatabaseParams): Opening {
    const { request, connection, pluginDatabase } = params;
    const migrationsPath = path.join(request.projectDir, connection.migrationsDir);

    const pluginMigrate = runWithPluginError("unknown", () => {
      return this.plugins.resolveMigrate([...connection.plugins], request.projectDir);
    });

    const contents = [pluginDatabase.cacheKey, pluginMigrate?.pluginName, migrationsPath];
    const key = buildConnectionKey(contents.join("#"), request);

    const connect = async () => {
      const sql = await this.openPluginDatabase({ ...params, migrationsPath, pluginMigrate });
      return { host: new PostgresDatabaseHost({ key, sql, checkCatalogChanges: false }) };
    };

    return { key, connect };
  }

  private async openPluginDatabase(params: OpenPluginDatabaseParams): Promise<Sql> {
    const { request, pluginDatabase, migrationsPath: migrationsDir, pluginMigrate } = params;
    const { projectDir } = request;
    const { pluginName } = pluginDatabase;

    const sql = await runWithFatalError(
      () => pluginDatabase.handler({ projectDir }),
      (error) => buildPluginFatalError({ plugin: pluginName, error }),
    );

    sql.options.prepare = false;

    try {
      const context: MigrateContext = {
        sql,
        migrationsDir,
        projectDir,
        get databaseUrl(): string {
          throw new Error(
            `The database of ${pluginName} has no URL. Run the migrations with \`sql\`.`,
          );
        },
      };

      await this.applyMigrations(context, pluginMigrate);
      await sql.unsafe("DISCARD ALL");
      return sql;
    } catch (error) {
      await sql.end().catch(() => undefined);
      throw error;
    }
  }

  private async buildDatabase(
    target: MigrationsTarget,
    pluginMigrate: PluginMigrate,
  ): Promise<void> {
    await this.createDatabase(target.connectionUrl, target.database);
    const sql = connectToMigrations(target.databaseUrl);

    try {
      const { databaseUrl, migrationsPath: migrationsDir, projectDir } = target;
      await this.applyMigrations({ sql, databaseUrl, migrationsDir, projectDir }, pluginMigrate);
    } finally {
      await sql.end();
    }
  }

  private async createDatabase(connectionUrl: string, database: string): Promise<void> {
    const admin = postgres(connectionUrl, { max: 1, onnotice: () => {} });

    try {
      const [{ withForce }] = await admin`
        SELECT current_setting('server_version_num')::int >= 130000 AS "withForce"
      `.catch(() => [{ withForce: false }]);

      const force = withForce === true ? " WITH (FORCE)" : "";
      await admin.unsafe(`DROP DATABASE IF EXISTS ${database}${force}`).catch(() => undefined);

      await runWithFatalError(
        () => admin.unsafe(`CREATE DATABASE ${database}`),
        buildDatabaseInitializationFatalError,
      );
    } finally {
      await admin.end();
    }
  }

  private listSqlFiles(directory: string): string[] {
    return fs.readdirSync(directory).flatMap((name) => {
      const file = path.join(directory, name);

      if (fs.statSync(file).isDirectory()) {
        return this.listSqlFiles(file);
      }

      return file.endsWith(".sql") ? [file] : [];
    });
  }

  private async runSqlMigrations(sql: Sql, migrationsPath: string): Promise<void> {
    const files = await runWithFatalError(
      async () => this.listSqlFiles(migrationsPath),
      (error) => buildMigrationsPathFatalError({ migrationsPath, error }),
    );

    for (const file of files) {
      await runWithFatalError(
        async () => sql.unsafe(await fs.promises.readFile(file, "utf8")),
        (error) => buildMigrationFatalError({ file, error }),
      );
    }
  }

  private applyMigrations(context: MigrateContext, pluginMigrate: PluginMigrate): Promise<void> {
    if (pluginMigrate === undefined) {
      return this.runSqlMigrations(context.sql, context.migrationsDir);
    }

    return runWithFatalError(
      () => pluginMigrate.handler(context),
      (error) => buildPluginFatalError({ plugin: pluginMigrate.pluginName, error }),
    );
  }
}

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

export class FatalWorkerError extends Error {
  constructor(readonly fatal: FatalError) {
    super(fatal.message);
  }
}

function buildConnectionKey(database: string, { connection }: WorkerRequest): string {
  return JSON.stringify([connection.kind, database]);
}

function connectToMigrations(databaseUrl: string): Sql {
  return postgres(databaseUrl, { prepare: false, fetch_types: false, onnotice: () => {} });
}

export function buildMigrationsDatabaseUrl(connectionUrl: string, database: string): string {
  const url = new URL(connectionUrl);
  url.pathname = `/${database}`;
  return url.toString();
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
  const hash = crypto.createHash("sha1").update(`${hashedDir}\0${migrationsDir}`).digest("hex");
  const baseName = path.posix.basename(portableDir);
  const name = baseName.replace(/[^a-zA-Z0-9]/g, "_").toLowerCase();
  const maxNameLength = 63 - "safeql__".length - 8;
  return `safeql_${name.slice(0, maxNameLength)}_${hash.slice(0, 8)}`;
}

async function runWithFatalError<T>(
  work: () => Promise<T>,
  fatal: (error: unknown) => FatalError,
): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw new FatalWorkerError(fatal(error));
  }
}

function runWithPluginError<T>(plugin: string, work: () => T): T {
  try {
    return work();
  } catch (error) {
    throw new FatalWorkerError(buildPluginFatalError({ plugin, error }));
  }
}
