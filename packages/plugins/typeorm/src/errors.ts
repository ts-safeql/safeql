export function describeError(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }

  return error.cause === undefined
    ? error.message
    : `${error.message}: ${describeError(error.cause)}`;
}

export function buildMigrationsError(problem: string): Error {
  return new Error(
    `${problem} List your migrations in the options of the plugin, such as: ${MIGRATIONS_EXAMPLE}`,
  );
}

const MIGRATIONS_EXAMPLE = 'migrations: ["src/migrations/*.ts"]';
