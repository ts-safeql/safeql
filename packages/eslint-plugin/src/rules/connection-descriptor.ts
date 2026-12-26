import type { ConnectionDescriptor } from "../workers/check-sql.messages";
import type { RuleOptionConnection, ShadowDatabaseConfig } from "./RuleOptions";

export function toConnectionDescriptor(connection: RuleOptionConnection): ConnectionDescriptor {
  if ("databaseUrl" in connection) {
    return { kind: "databaseUrl", databaseUrl: connection.databaseUrl };
  }

  if ("migrationsDir" in connection) {
    return {
      kind: "migrations",
      migrationsDir: connection.migrationsDir,
      ...toShadowDatabaseOptions(connection),
      plugins: listPluginEntries(connection),
    };
  }

  if (connection.plugins && connection.plugins.length > 0) {
    return {
      kind: "plugins",
      ...toShadowDatabaseOptions(connection),
      plugins: listPluginEntries(connection),
    };
  }

  throw new Error(
    "Invalid connection configuration: must specify databaseUrl, migrationsDir, or plugins",
  );
}

function toShadowDatabaseOptions(connection: ShadowDatabaseConfig) {
  return {
    connectionUrl: connection.connectionUrl ?? DEFAULT_CONNECTION_URL,
    databaseName: connection.databaseName ?? null,
    watchMode: connection.watchMode ?? true,
  };
}

const DEFAULT_CONNECTION_URL = "postgres://postgres:postgres@localhost:5432/postgres";

export function listPluginEntries(connection: RuleOptionConnection) {
  return (connection.plugins ?? []).map((plugin) => ({
    package: plugin.package,
    config: plugin.config ?? {},
  }));
}
