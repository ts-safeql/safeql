import type {
  Diagnostic,
  EngineOptions,
  QueryUnit,
  RenderOptions,
  Rendered,
} from "@ts-safeql/engine";

type PluginEntry = Readonly<{ package: string; config: Readonly<Record<string, unknown>> }>;

export type ConnectionDescriptor = Readonly<
  | { kind: "databaseUrl"; databaseUrl: string }
  | {
      kind: "migrations";
      migrationsDir: string;
      connectionUrl: string;
      databaseName: string | null;
      watchMode: boolean;
      plugins: readonly PluginEntry[];
    }
  | { kind: "plugins"; plugins: readonly PluginEntry[] }
>;

export interface WorkerRequest {
  readonly version: 2;
  readonly projectDir: string;
  readonly connection: ConnectionDescriptor;
  readonly keepAlive: boolean;
  readonly options: EngineOptions;
  readonly renderOptions: RenderOptions;
  readonly units: readonly QueryUnit[];
}

export type FatalError = Readonly<
  | { kind: "invalid-migrations-path" | "database-initialization" | "internal"; message: string }
  | { kind: "invalid-migration"; file: string; message: string }
  | { kind: "plugin"; plugin: string; message: string }
>;

export type QueryOutcome = Readonly<
  | { kind: "ok"; output: Rendered["output"] }
  | { kind: "diagnostics"; diagnostics: readonly Diagnostic[] }
>;

export type WorkerResponse = Readonly<
  | { version: 2; kind: "outcomes"; outcomes: readonly QueryOutcome[] }
  | { version: 2; kind: "fatal"; error: FatalError }
>;
