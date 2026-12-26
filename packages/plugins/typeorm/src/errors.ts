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

type DataSourceErrorParams = { file: string; reason: string };

export function buildDataSourceError({ file, reason }: DataSourceErrorParams): Error {
  return new Error(
    [
      `SafeQL couldn't run "${file}": ${reason}`,
      "To build the database without running it, replace `dataSource` with `migrations` in your ESLint config, such as:",
      `typeorm({ ${MIGRATIONS_EXAMPLE} })`,
      "Add `schema`, `metadataTableName` and `migrationsTableName` if your data source sets them.",
    ].join("\n"),
  );
}

const MIGRATIONS_EXAMPLE = 'migrations: ["src/migrations/*.ts"]';
