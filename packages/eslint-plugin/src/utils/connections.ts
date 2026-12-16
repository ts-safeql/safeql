import { connectDatabaseHost, PostgresDatabaseHost } from "@ts-safeql/engine";
import type { FatalError, WorkerRequest } from "../workers/check-sql.messages";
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
import chokidar from "chokidar";
import postgres, { type Sql } from "postgres";

export type Connection = Readonly<{
  host: PostgresDatabaseHost;
  pluginName?: string;
  removePlugins?: () => void;
}>;

type PluginsConnection = Extract<WorkerRequest["connection"], { kind: "plugins" }>;
type MigrationsConnection = Extract<WorkerRequest["connection"], { kind: "migrations" }>;

type ApplyMigrationsParams = {
  sql: Sql;
  databaseUrl: string;
  migrationsPath: string;
  projectDir: string;
  pluginMigrate: ReturnType<PluginManager["resolveMigrate"]>;
};

export class ConnectionOpener {
  private readonly plugins = new PluginManager();
  private readonly watcher = new DirectoryWatcher();
  private readonly connections = new Map<string, Promise<Connection>>();

  async open(request: WorkerRequest): Promise<Connection> {
    const key = this.buildConnectionKey(request);
    const pending = this.connections.get(key) ?? this.connect(request);
    this.connections.set(key, pending);

    return await pending.catch((error: unknown) => {
      this.connections.delete(key);
      throw error;
    });
  }

  async close(request: WorkerRequest): Promise<void> {
    const key = this.buildConnectionKey(request);
    const connected = await this.connections.get(key)?.catch(() => undefined);
    this.connections.delete(key);
    connected?.removePlugins?.();
    await connected?.host.close();
  }

  private async connect(request: WorkerRequest): Promise<Connection> {
    const { connection, options } = request;
    const { checkUnions } = options;

    switch (connection.kind) {
      case "databaseUrl":
        return { host: connectDatabaseHost({ databaseUrl: connection.databaseUrl, checkUnions }) };
      case "plugins":
        return this.openPluginConnection(request, connection);
      case "migrations":
        return this.openMigrationsConnection(request, connection);
    }
  }

  private async openPluginConnection(
    request: WorkerRequest,
    connection: PluginsConnection,
  ): Promise<Connection> {
    const { projectDir } = request;
    const { checkUnions } = request.options;
    const entries = [...connection.plugins];

    const resolved = runWithPluginError("plugin-resolution", () => {
      return this.plugins.resolveConnection(entries, projectDir);
    });

    if (resolved === undefined) {
      const error = "None of the loaded SafeQL plugins provide a createConnection hook.";
      throw new FatalWorkerError(buildPluginFatalError({ plugin: "plugin-resolution", error }));
    }

    const { pluginName, cacheKey } = resolved;

    const sql = await runWithFatalError(
      () => resolved.handler(),
      (error) => buildPluginFatalError({ plugin: pluginName, error }),
    );

    sql.options.prepare = false;
    const removePlugins = () => this.plugins.evictPlugins(entries, projectDir);

    return {
      host: new PostgresDatabaseHost({ key: cacheKey, sql, checkUnions }),
      pluginName,
      removePlugins,
    };
  }

  private async openMigrationsConnection(
    request: WorkerRequest,
    connection: MigrationsConnection,
  ): Promise<Connection> {
    const { projectDir } = request;
    const { checkUnions } = request.options;
    const { connectionUrl, migrationsDir } = connection;

    const database =
      connection.databaseName ??
      buildShadowDatabaseName({ projectDir, migrationsDir, platform: process.platform });

    const databaseUrl = buildMigrationsDatabaseUrl(connectionUrl, database);
    const migrationsPath = path.join(projectDir, migrationsDir);

    if (connection.watchMode) {
      this.watcher.watch(migrationsPath, () => void this.close(request));
    }

    const pluginMigrate = runWithPluginError("unknown", () => {
      return this.plugins.resolveMigrate([...connection.plugins], projectDir);
    });

    await this.createDatabase(connectionUrl, database);
    const sql = postgres(databaseUrl, { prepare: false, fetch_types: false, onnotice: () => {} });

    const host = new PostgresDatabaseHost({
      key: databaseUrl,
      sql,
      checkUnions,
      checkCatalogChanges: false,
    });

    await this.applyMigrations({ sql, databaseUrl, migrationsPath, projectDir, pluginMigrate });
    return { host };
  }

  private buildConnectionKey({ projectDir, connection, options }: WorkerRequest): string {
    switch (connection.kind) {
      case "migrations":
        return JSON.stringify([projectDir, { ...connection, plugins: [] }, options.checkUnions]);
      case "databaseUrl":
      case "plugins":
        return JSON.stringify([projectDir, connection, options.checkUnions]);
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

  private applyMigrations(params: ApplyMigrationsParams): Promise<void> {
    const { pluginMigrate, migrationsPath, ...context } = params;

    if (pluginMigrate === undefined) {
      return this.runSqlMigrations(params.sql, migrationsPath);
    }

    return runWithFatalError(
      () => pluginMigrate.handler({ ...context, migrationsDir: migrationsPath }),
      (error) => buildPluginFatalError({ plugin: pluginMigrate.pluginName, error }),
    );
  }
}

class DirectoryWatcher {
  private readonly onChangeByDirectory = new Map<string, () => void>();

  private readonly watcher = chokidar
    .watch([], { ignoreInitial: true })
    .on("all", (_, filePath) => this.handleChange(filePath));

  watch(directory: string, onChange: () => void) {
    if (this.onChangeByDirectory.has(directory)) {
      return;
    }

    this.onChangeByDirectory.set(directory, onChange);
    this.watcher.add(directory);
  }

  private handleChange(filePath: string) {
    for (const [directory, onChange] of this.onChangeByDirectory) {
      if (filePath.startsWith(directory)) {
        return onChange();
      }
    }
  }
}

export class FatalWorkerError extends Error {
  constructor(readonly fatal: FatalError) {
    super(fatal.message);
  }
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

function runWithFatalError<T>(
  work: () => Promise<T>,
  fatal: (error: unknown) => FatalError,
): Promise<T> {
  return work().catch((error: unknown) => {
    throw new FatalWorkerError(fatal(error));
  });
}

function runWithPluginError<T>(plugin: string, work: () => T): T {
  try {
    return work();
  } catch (error) {
    throw new FatalWorkerError(buildPluginFatalError({ plugin, error }));
  }
}
