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
        "expect the rows and their count from an update",
        "dataSource.query<[{ id: number }[], number]>(\"UPDATE member SET first_name = 'a' RETURNING id\")",
      ),
      accept(
        "expect no type from an update that returns no rows",
        `dataSource.query("UPDATE member SET last_name = 'x'")`,
      ),
      accept(
        "keep the type of an update and a delete that return no rows",
        dedent`
          type Changed = [unknown[], number];
          dataSource.query<[unknown[], number]>("UPDATE member SET last_name = 'x'");
          dataSource.query<[{ id: number }[], number]>("DELETE FROM member");
          dataSource.query<Changed>("DELETE FROM member");
        `,
      ),
      accept(
        "expect only the rows from a merge",
        dedent`
          dataSource.query<{ id: number }[]>(\`
            MERGE INTO member m USING (SELECT 1 AS id) s ON m.id = s.id
            WHEN MATCHED THEN UPDATE SET last_name = 'x'
            RETURNING m.id
          \`);
        `,
      ),
      accept(
        "expect only the rows from a select that reads an update",
        dedent`
          dataSource.query<{ id: number }[]>(\`
            WITH changed AS (UPDATE member SET last_name = NULL RETURNING id)
            SELECT id FROM changed
          \`);
        `,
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
        name: "should fix a wrong type of an update that returns no rows",
        options: withConnection(),
        code: toSource(`dataSource.query<{ id: number }[]>("UPDATE member SET last_name = 'x'");`),
        output: toSource(
          `dataSource.query<[unknown[], number]>("UPDATE member SET last_name = 'x'");`,
        ),
        errors: [{ messageId: "incorrectTypeAnnotations" }],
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
      {
        name: "should fix an update typed as rows only",
        options: withConnection(),
        code: toSource('dataSource.query<{ id: number }[]>("DELETE FROM member RETURNING id");'),
        output: toSource(
          'dataSource.query<[{ id: number }[], number]>("DELETE FROM member RETURNING id");',
        ),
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
