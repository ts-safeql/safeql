import { TestDatabaseProvisioner } from "@ts-safeql/test-utils";
import type { TestProject } from "vitest/node";
import { runCheckSqlMigrations } from "./check-sql.migrations";

export default async function setup({ provide }: TestProject) {
  const testDatabase = await new TestDatabaseProvisioner().create();

  try {
    await runCheckSqlMigrations(testDatabase.sql);
  } catch (error) {
    await testDatabase.remove();
    throw error;
  }
  await testDatabase.sql.end();

  provide("checkSqlDatabaseUrl", testDatabase.url);

  return async () => {
    await testDatabase.remove();
  };
}
