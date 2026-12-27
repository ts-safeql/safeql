import { connectDatabaseHost, PostgresDatabaseHost } from "@ts-safeql/engine";
import type { FatalError, WorkerRequest } from "../workers/check-sql.messages";
import type { MigrateContext } from "@ts-safeql/plugin-utils";
import { PluginManager, quoteLiteral } from "@ts-safeql/plugin-utils";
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

type BuildOptions = Readonly<{
  pluginMigrate: PluginMigrate;
  builtBy: readonly unknown[] | undefined;
}>;

type PluginDatabase = NonNullable<ReturnType<PluginManager["resolveShadowDatabase"]>>;

type PluginDatabaseParams = {
  request: WorkerRequest;
  connection: MigrationsConnection;
  pluginDatabase: PluginDatabase;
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
      const directory = path.resolve(projectDir, connection.migrationsDir);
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

    if (connection.kind === "plugins") {
      const cached = this.plugins.getCachedConnection([...connection.plugins], projectDir);
      return cached && buildConnectionKey(cached.cacheKey, request);
    }

    const pluginDatabaseKey = buildPluginDatabaseKey(request, connection);

    return this.connections.has(pluginDatabaseKey)
      ? pluginDatabaseKey
      : this.resolveMigrationsOpening(request, connection).key;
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
    const migrationsPath = path.resolve(projectDir, migrationsDir);

    const connect = async () => {
      const pluginMigrate = runWithPluginError("unknown", () => {
        return this.plugins.resolveMigrate([...connection.plugins], projectDir);
      });

      const target = { connectionUrl, database, databaseUrl, migrationsPath, projectDir };
      const builtBy = pluginMigrate && [connection.plugins, THIS_PROCESS];
      await this.buildDatabase(target, { pluginMigrate, builtBy });

      const sql = connectToMigrations(databaseUrl);
      const hostOptions = { key: databaseUrl, sql, checkCatalogChanges: false };
      return { host: new PostgresDatabaseHost(hostOptions) };
    };

    return { key: buildConnectionKey(databaseUrl, request), connect };
  }

  private resolvePluginDatabaseOpening(params: PluginDatabaseParams): Opening {
    const key = buildPluginDatabaseKey(params.request, params.connection);

    const connect = async () => {
      const sql = await this.openPluginDatabase(params);
      return { host: new PostgresDatabaseHost({ key, sql, checkCatalogChanges: false }) };
    };

    return { key, connect };
  }

  private async openPluginDatabase(params: PluginDatabaseParams): Promise<Sql> {
    const { request, connection, pluginDatabase } = params;
    const { projectDir } = request;
    const { pluginName } = pluginDatabase;

    const pluginMigrate = runWithPluginError("unknown", () => {
      return this.plugins.resolveMigrate([...connection.plugins], projectDir);
    });

    const sql = await runWithFatalError(
      () => pluginDatabase.handler({ projectDir }),
      (error) => buildPluginFatalError({ plugin: pluginName, error }),
    );

    sql.options.prepare = false;

    try {
      const context: MigrateContext = {
        sql,
        migrationsDir: path.resolve(projectDir, connection.migrationsDir),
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
    { pluginMigrate, builtBy }: BuildOptions,
  ): Promise<void> {
    const { connectionUrl, database, databaseUrl, migrationsPath, projectDir } = target;
    const admin = postgres(connectionUrl, { max: 1, onnotice: () => {} });

    try {
      await runWithFatalError(async () => {
        await admin.unsafe("SET statement_timeout = 0; SET lock_timeout = 0");
        await admin`SELECT pg_advisory_lock(hashtextextended(${`safeql:${database}`}, 0))`;
      }, buildDatabaseInitializationFatalError);

      const files = await this.readMigrations(migrationsPath);
      const version = hash([files, builtBy]);

      if ((await this.readVersion(admin, database)) === version) {
        return;
      }

      await this.createDatabase(admin, database);
      const sql = connectToMigrations(databaseUrl);
      const context = { sql, databaseUrl, migrationsDir: migrationsPath, projectDir };
      await this.applyMigrations(context, pluginMigrate).finally(() => sql.end());
      await admin.unsafe(`COMMENT ON DATABASE ${database} IS ${quoteLiteral(version)}`);
    } finally {
      await admin.end();
    }
  }

  private async readVersion(admin: Sql, database: string): Promise<string | null> {
    const [found] = await admin`
      SELECT shobj_description(oid, 'pg_database') AS version
      FROM pg_database WHERE datname = ${database}
    `;

    return found?.version ?? null;
  }

  private async createDatabase(admin: Sql, database: string): Promise<void> {
    const [{ withForce }] = await admin`
      SELECT current_setting('server_version_num')::int >= 130000 AS "withForce"
    `.catch(() => [{ withForce: false }]);

    const force = withForce === true ? " WITH (FORCE)" : "";
    await admin.unsafe(`DROP DATABASE IF EXISTS ${database}${force}`).catch(() => undefined);

    await runWithFatalError(
      () => admin.unsafe(`CREATE DATABASE ${database}`),
      buildDatabaseInitializationFatalError,
    );
  }

  private async readMigrations(migrationsPath: string): Promise<[file: string, text: string][]> {
    if (!fs.existsSync(migrationsPath)) {
      return [];
    }

    return await runWithFatalError(
      async () => {
        return this.listFiles(migrationsPath).map((file) => {
          return [path.relative(migrationsPath, file), fs.readFileSync(file, "utf8")];
        });
      },
      (error) => buildMigrationsPathFatalError({ migrationsPath, error }),
    );
  }

  private listFiles(directory: string): string[] {
    return fs.readdirSync(directory).flatMap((name) => {
      const file = path.join(directory, name);
      return fs.statSync(file).isDirectory() ? this.listFiles(file) : [file];
    });
  }

  private async runSqlMigrations(sql: Sql, migrationsPath: string): Promise<void> {
    const files = await runWithFatalError(
      async () => this.listFiles(migrationsPath).filter((file) => file.endsWith(".sql")),
      (error) => buildMigrationsPathFatalError({ migrationsPath, error }),
    );

    for (const file of files) {
      await runWithFatalError(
        async () => sql.unsafe(await fs.promises.readFile(file, "utf8")),
        (error) => buildMigrationFatalError({ file, error }),
      );
    }
  }

  private async applyMigrations(
    context: MigrateContext,
    pluginMigrate: PluginMigrate,
  ): Promise<void> {
    const result =
      pluginMigrate !== undefined &&
      (await runWithFatalError(
        () => pluginMigrate.handler(context),
        (error) => buildPluginFatalError({ plugin: pluginMigrate.pluginName, error }),
      ));

    if (result === false) {
      await this.runSqlMigrations(context.sql, context.migrationsDir);
    }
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

function buildPluginDatabaseKey(request: WorkerRequest, connection: MigrationsConnection): string {
  const migrationsPath = path.resolve(request.projectDir, connection.migrationsDir);
  return buildConnectionKey(JSON.stringify([migrationsPath, connection.plugins]), request);
}

const THIS_PROCESS = `${process.pid} ${performance.timeOrigin}`;

function hash(value: unknown): string {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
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
