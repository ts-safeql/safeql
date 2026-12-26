import type {
  Diagnostic,
  EngineOptions,
  QueryUnit,
  RenderOptions,
  Rendered,
} from "@ts-safeql/engine";
import type { EntityClass, StatementKind } from "@ts-safeql/plugin-utils";

export type PluginEntry = Readonly<{ package: string; config: Readonly<Record<string, unknown>> }>;

export interface MigrationsConnection {
  readonly kind: "migrations";
  readonly migrationsDir: string;
  readonly connectionUrl: string;
  readonly databaseName: string | null;
  readonly watchMode: boolean;
  readonly plugins: readonly PluginEntry[];
}

export interface PluginsConnection {
  readonly kind: "plugins";
  readonly connectionUrl: string;
  readonly databaseName: string | null;
  readonly watchMode: boolean;
  readonly plugins: readonly PluginEntry[];
}

export type ConnectionDescriptor =
  Readonly<{ kind: "databaseUrl"; databaseUrl: string }> | MigrationsConnection | PluginsConnection;

export interface WorkerRequest {
  readonly version: 2;
  readonly projectDir: string;
  readonly connection: ConnectionDescriptor;
  readonly keepAlive: boolean;
  readonly options: EngineOptions;
  readonly renderOptions: RenderOptions;
  readonly units: readonly QueryUnit[];
}

export interface EntityRequest {
  readonly projectDir: string;
  readonly connection: ConnectionDescriptor;
  readonly plugins: readonly PluginEntry[];
  readonly keepAlive: boolean;
  readonly entity: EntityClass;
}

export type EntityResponse = Readonly<
  { kind: "answer"; hasEntity: boolean } | { kind: "fatal"; error: FatalError }
>;

export type FatalError = Readonly<
  | { kind: "invalid-migrations-path" | "database-initialization" | "internal"; message: string }
  | { kind: "invalid-migration"; file: string; message: string }
  | { kind: "plugin"; plugin: string; message: string }
>;

export type QueryOutcome = Readonly<
  | { kind: "ok"; output: Rendered["output"]; statement: StatementKind }
  | { kind: "diagnostics"; diagnostics: readonly Diagnostic[] }
>;

export type WorkerResponse = Readonly<
  | { version: 2; kind: "outcomes"; outcomes: readonly QueryOutcome[] }
  | { version: 2; kind: "fatal"; error: FatalError }
>;
