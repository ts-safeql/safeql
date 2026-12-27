import { InvalidTestCase, RuleTester } from "@typescript-eslint/rule-tester";
import parser from "@typescript-eslint/parser";
import path from "path";
import { afterAll, describe, inject, it } from "vitest";
import rules from "..";
import { RuleOptionConnection, RuleOptions } from "../RuleOptions";

declare module "vitest" {
  interface ProvidedContext {
    checkSqlDatabaseUrl: string;
  }
}

const COLD_START_TOLERANT_TIMEOUT_MS = 30_000;

RuleTester.describe = describe;
RuleTester.it = (name, fn) => it(name, fn, COLD_START_TOLERANT_TIMEOUT_MS);
RuleTester.itOnly = (name, fn) => it.only(name, fn, COLD_START_TOLERANT_TIMEOUT_MS);
RuleTester.afterAll = afterAll;

const tsFixtureDir = path.resolve(__dirname, "../ts-fixture");

export const checkSqlRule = rules["check-sql"];

type CheckSqlMessageId = keyof (typeof rules)["check-sql"]["meta"]["messages"];

export const ruleTester = new RuleTester({
  languageOptions: {
    parser: parser,
    parserOptions: {
      projectService: true,
      tsconfigRootDir: tsFixtureDir,
    },
  },
  settings: {},
});

function createConnections(databaseUrl: string) {
  const buildConnection = <T extends object>(rest: T) => ({
    ...rest,
    databaseUrl,
  });

  return {
    base: buildConnection({ targets: [{ wrapper: "conn.query" }] }),
    withSkipTypeAnnotations: buildConnection({
      targets: [{ wrapper: "conn.query", skipTypeAnnotations: true }],
    }),
    withGlobWrapper: buildConnection({
      targets: [{ wrapper: "conn.+(query|queryOne|queryOneOrNone)" }],
    }),
    withRegexWrapper: buildConnection({
      targets: [{ wrapper: { regex: "conn.(query|queryOne|queryOneOrNone)" } }],
    }),
    withMaxDepthOf: (maxDepth: number) => {
      return buildConnection({ targets: [{ wrapper: "conn.query", maxDepth }] });
    },
    withTag: buildConnection({ targets: [{ tag: "sql" }] }),
    withPluginSourcemap: buildConnection({
      plugins: [
        {
          package: path.resolve(tsFixtureDir, "sourcemap-plugin.ts"),
          config: {},
        },
      ],
    }),
    withPluginTransform: buildConnection({
      plugins: [{ package: path.resolve(tsFixtureDir, "tag-transform-plugin.ts"), config: {} }],
    }),
    withPluginTargetPriority: buildConnection({
      plugins: [
        {
          package: path.resolve(tsFixtureDir, "skip-target-plugin.ts"),
          config: {},
        },
        {
          package: path.resolve(tsFixtureDir, "sourcemap-plugin.ts"),
          config: {},
        },
      ],
    }),
    withMemberTag: buildConnection({ targets: [{ tag: "Db.sql" }] }),
    withGlobTag: buildConnection({ targets: [{ tag: "+(conn1|conn2).sql" }] }),
    withRegexTag: buildConnection({
      targets: [{ tag: { regex: "(conn1|conn2).sql" } }],
    }),
  } satisfies Record<string, RuleOptionConnection | ((...args: never[]) => RuleOptionConnection)>;
}

export function setupCheckSqlRuleTester() {
  const databaseUrl = inject("checkSqlDatabaseUrl");
  const connections = createConnections(databaseUrl);

  function invalidQueryAt({
    line,
    columns,
    error,
    code,
    connection,
  }: {
    line: number;
    columns: [number, number];
    error: string;
    code: string;
    connection?: RuleOptionConnection;
  }): InvalidTestCase<CheckSqlMessageId, RuleOptions> {
    const [column, endColumn] = columns;
    const [message] = error.split("\n");

    return {
      name: `${line}:[${column}:${endColumn}] - ${message}`,
      options: buildConnectionOptions(connection ?? connections.withTag),
      code,
      errors: [
        {
          messageId: "invalidQuery",
          data: { error },
          line,
          endLine: line,
          column,
          endColumn,
        },
      ],
    };
  }

  return { databaseUrl, connections, withConnection: buildConnectionOptions, invalidQueryAt };
}

function buildConnectionOptions(
  connection: RuleOptionConnection,
  options?: Partial<RuleOptionConnection>,
): RuleOptions {
  return [{ connections: [{ ...connection, ...options }] }];
}
