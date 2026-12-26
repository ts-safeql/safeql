import { rules } from "@ts-safeql/eslint-plugin";
import { createPluginRuleTester } from "@ts-safeql/test-utils/rule-tester";
import path from "node:path";
import { describe } from "vitest";

const ruleTester = createPluginRuleTester(path.resolve(import.meta.dirname, "./ts-fixture"));

describe("plugin-pglite", () => {
  const buildOptions = (migrationsDir: string) => {
    const config = { extensions: ["@electric-sql/pglite-pgvector"] };

    return [
      {
        connections: {
          migrationsDir,
          plugins: [{ package: "@ts-safeql/plugin-pglite", config }],
          targets: [{ tag: "sql" }],
        },
      },
    ];
  };

  const options = buildOptions("test/migrations");

  const kyselyOptions = [
    {
      connections: {
        migrationsDir: "test/kysely-migrations",
        plugins: [
          { package: "@ts-safeql/plugin-pglite", config: {} },
          { package: "@ts-safeql/plugin-kysely", config: {} },
        ],
        targets: [{ tag: "sql" }],
      },
    },
  ];

  ruleTester.run("queries checked against PGlite", rules["check-sql"], {
    valid: [
      {
        name: "should accept a query on the migrated tables",
        options,
        code: "sql<{ id: number; bio: string | null }>`SELECT id, bio FROM member`;",
      },
      {
        name: "should accept operators of an extension PGlite comes with",
        options,
        code: "sql<{ same: boolean }>`SELECT email = 'Ann@example.com' AS same FROM member`;",
      },
      {
        name: "should accept operators of an extension from the config",
        options,
        code: "sql<{ distance: number | null }>`SELECT embedding <-> '[1,2,3]' AS distance FROM note`;",
      },
    ],
    invalid: [
      {
        name: "should report an unknown column and keep checking the other queries",
        options,
        code: "sql`SELECT missing FROM member`;\nsql`SELECT nope FROM note`;",
        errors: [
          { messageId: "invalidQuery", data: { error: 'column "missing" does not exist' } },
          { messageId: "invalidQuery", data: { error: 'column "nope" does not exist' } },
        ],
      },
      {
        name: "should fix a type that does not match the migrated tables",
        options,
        code: "sql<{ bio: string }>`SELECT bio FROM member`;",
        output: "sql<{ bio: string | null }>`SELECT bio FROM member`;",
        errors: [{ messageId: "incorrectTypeAnnotations" }],
      },
    ],
  });

  ruleTester.run("queries checked against Kysely migrations", rules["check-sql"], {
    valid: [
      {
        name: "should accept a query on a table from a Kysely migration",
        options: kyselyOptions,
        code: "sql<{ id: number; name: string }>`SELECT id, name FROM person`;",
      },
    ],
    invalid: [
      {
        name: "should report a column that no Kysely migration adds",
        options: kyselyOptions,
        code: "sql`SELECT missing FROM person`;",
        errors: [{ messageId: "invalidQuery", data: { error: 'column "missing" does not exist' } }],
      },
    ],
  });
});
