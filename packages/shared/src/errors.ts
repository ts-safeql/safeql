import path from "path";

export class InvalidConfigError extends Error {}

export function buildDatabaseInitializationFatalError(error: unknown) {
  const reason = error instanceof Error ? describeError(error) : "Unknown error";

  return {
    kind: "database-initialization",
    message: `Database initialization failed (${reason})`,
  } as const;
}

interface MigrationsPathFatalErrorParams {
  migrationsPath: string;
  error: unknown;
}

export function buildMigrationsPathFatalError(params: MigrationsPathFatalErrorParams) {
  const { migrationsPath, error } = params;

  return {
    kind: "invalid-migrations-path",
    message: `Failed to read migrations directory "${migrationsPath}" (${describeError(error)})`,
  } as const;
}

interface MigrationFatalErrorParams {
  file: string;
  error: unknown;
}

export function buildMigrationFatalError({ file, error }: MigrationFatalErrorParams) {
  return {
    kind: "invalid-migration",
    file,
    message: `Failed to run migration "${path.basename(file)}" (${describeError(error)})`,
  } as const;
}

export function buildInternalFatalError(error: unknown) {
  const reason = error instanceof Error ? describeError(error) : `Unknown (${error})`;
  return { kind: "internal", message: `Internal error: ${reason}` } as const;
}

interface PluginFatalErrorParams {
  plugin: string;
  error: unknown;
}

export function buildPluginFatalError({ plugin, error }: PluginFatalErrorParams) {
  return { kind: "plugin", plugin, message: `[${plugin}] ${describeError(error)}` } as const;
}

export function describeError(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }

  if (error instanceof AggregateError) {
    return error.errors
      .map((inner) => (inner instanceof Error ? inner.message : String(inner)))
      .join(", ");
  }

  return error.message;
}
