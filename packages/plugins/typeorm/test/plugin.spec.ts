import { rules } from "@ts-safeql/eslint-plugin";
import { createPluginRuleTester, usePluginTestDatabase } from "@ts-safeql/test-utils/rule-tester";
import dedent from "dedent";
import path from "path";
import { describe } from "vitest";

const ruleTester = createPluginRuleTester(path.resolve(__dirname, "./ts-fixture"));

const typeormPlugin = { package: path.resolve(__dirname, "../src/index.ts"), config: {} };

const schema = dedent`
  CREATE TABLE member (
    id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
    first_name TEXT NOT NULL,
    last_name TEXT
  );
`;

describe("TypeORM raw SQL", () => {
  const withConnection = usePluginTestDatabase({ plugins: [typeormPlugin], schema });

  const accept = (name: string, code: string) => ({
    name: `should ${name}`,
    options: withConnection(),
    code: toSource(code),
  });

  ruleTester.run("check-sql", rules["check-sql"], {
    valid: [
      accept(
        "check a query run on a data source",
        'dataSource.query<{ id: number }[]>("SELECT id FROM member")',
      ),
      accept(
        "check a query run on an entity manager",
        "manager.query<{ id: number }[]>(`SELECT id FROM member`)",
      ),
      accept(
        "check a query run on a repository",
        'repository.query<{ last_name: string | null }[]>("SELECT last_name FROM member")',
      ),
      accept(
        "check a query runner's query, which has no type parameter",
        'queryRunner.query("SELECT id FROM member")',
      ),
      accept(
        "read a query held in a constant",
        dedent`
          const listIds = "SELECT id FROM member";
          dataSource.query<{ id: number }[]>(listIds);
        `,
      ),
      accept(
        "leave a query method that does not come from TypeORM",
        dedent`
          declare const client: { query(text: string): void };
          client.query("SELECT nope FROM member");
        `,
      ),
      accept(
        "leave a query whose text is built at runtime",
        dedent`
          declare function buildQuery(): [string, unknown[]];
          dataSource.query(...buildQuery());
        `,
      ),
    ],
    invalid: [
      {
        name: "should report an unknown column where it is written",
        options: withConnection(),
        code: toSource('dataSource.query("SELECT nope FROM member");'),
        errors: [{ messageId: "invalidQuery", line: 10, column: 26, endLine: 10, endColumn: 30 }],
      },
      {
        name: "should add the row array as the missing type parameter",
        options: withConnection(),
        code: toSource('dataSource.query("SELECT id FROM member");'),
        output: toSource('dataSource.query<{ id: number }[]>("SELECT id FROM member");'),
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
      {
        name: "should fix a wrong row type",
        options: withConnection(),
        code: toSource('manager.query<{ id: string }[]>("SELECT id FROM member");'),
        output: toSource('manager.query<{ id: number }[]>("SELECT id FROM member");'),
        errors: [{ messageId: "incorrectTypeAnnotations" }],
      },
    ],
  });
});

function toSource(code: string) {
  return dedent`
    import type { DataSource, EntityManager, QueryRunner, Repository } from "typeorm";

    declare const dataSource: DataSource;
    declare const manager: EntityManager;
    declare const queryRunner: QueryRunner;
    declare const repository: Repository<{ id: number }>;
    declare const id: number;
    declare const name: string;

    ${code}
  `;
}
