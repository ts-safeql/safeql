import parser from "@typescript-eslint/parser";
import { RuleTester } from "@typescript-eslint/rule-tester";
import { afterAll, beforeAll, describe, it } from "vitest";
import { type TestDatabaseHandle, TestDatabaseProvisioner } from "./test-database";

type PluginEntry = { package: string; config: Record<string, unknown> };

export function createPluginRuleTester(fixtureDir: string): RuleTester {
  RuleTester.describe = describe;
  RuleTester.it = it;
  RuleTester.itOnly = it.only;
  RuleTester.afterAll = afterAll;

  return new RuleTester({
    languageOptions: {
      parser,
      parserOptions: { projectService: true, tsconfigRootDir: fixtureDir },
    },
  });
}

type UsePluginTestDatabaseParams = { schema: string; plugins: PluginEntry[] };

export function usePluginTestDatabase(params: UsePluginTestDatabaseParams) {
  const provisioner = new TestDatabaseProvisioner();
  const databaseName = provisioner.generateDatabaseName();
  let database: TestDatabaseHandle | undefined;

  beforeAll(async () => {
    database = await provisioner.create({ databaseName });
    await database.sql.unsafe(params.schema);
  });

  afterAll(async () => {
    await database?.remove();
  });

  return (overrides?: Record<string, unknown>) => {
    return [
      {
        connections: [
          {
            plugins: params.plugins,
            keepAlive: false,
            ...overrides,
            databaseUrl: provisioner.buildDatabaseUrl(databaseName),
          },
        ],
      },
    ];
  };
}
