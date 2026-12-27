import { rules } from "@ts-safeql/eslint-plugin";
import { createPluginRuleTester, usePluginTestDatabase } from "@ts-safeql/test-utils/rule-tester";
import dedent from "dedent";
import path from "path";
import { describe } from "vitest";

const ruleTester = createPluginRuleTester(path.resolve(__dirname, "./ts-fixture"));
const looseRuleTester = createPluginRuleTester(path.resolve(__dirname, "./loose-ts-fixture"));

const typeormPlugin = { package: path.resolve(__dirname, "../src/index.ts"), config: {} };

const schema = dedent`
  CREATE TABLE member (
    id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
    name TEXT,
    location POINT NOT NULL
  );
`;

describe("query()", () => {
  const withConnection = usePluginTestDatabase({ plugins: [typeormPlugin], schema });

  ruleTester.run("check-sql", rules["check-sql"], {
    valid: [
      {
        name: "should accept the rows of a data source, a manager and a repository",
        options: withConnection(),
        code: toSource(dedent`
          dataSource.query<{ id: number }[]>("SELECT id FROM member");
          manager.query<{ name: string | null }[]>("SELECT name FROM member");
          repository.query<{ location: { x: number; y: number } }[]>("SELECT location FROM member");
        `),
      },
      {
        name: "should accept the query() of an entity, whose type argument is the entity",
        options: withConnection(),
        code: toSource(dedent`
          class Member extends BaseEntity { id!: number }
          Member.query("SELECT id FROM member");
        `),
      },
      {
        name: "should leave several statements in one query",
        options: withConnection(),
        code: toSource(
          'queryRunner.query("CREATE TABLE team (id INT); CREATE INDEX ON team (id);");',
        ),
      },
      {
        name: "should accept the rows and their count from an update and a delete",
        options: withConnection(),
        code: toSource(dedent`
          interface Member { name: string; id: number }
          type Changed = [Member[], number];
          const update = "UPDATE member SET name = 'x' RETURNING id, name";
          dataSource.query<Changed>(update);
          dataSource.query<[rows: Member[], count: number]>(update);
          dataSource.query<[unknown[], number]>("DELETE FROM member");
          dataSource.query("DELETE FROM member");
        `),
      },
      {
        name: "should accept only the rows from an insert, a merge and a select of updated rows",
        options: withConnection(),
        code: toSource(dedent`
          dataSource.query<{ id: number }[]>(\`
            INSERT INTO member (location) VALUES ('(1,2)') RETURNING id
          \`);
          dataSource.query<unknown[]>(\`
            MERGE INTO member m USING (SELECT 1 AS id) s ON m.id = s.id
            WHEN MATCHED THEN UPDATE SET name = 'x'
          \`);
          dataSource.query<{ id: number }[]>(\`
            WITH changed AS (UPDATE member SET name = NULL RETURNING id) SELECT id FROM changed
          \`);
        `),
      },
      {
        name: "should leave a query() that is not TypeORM's",
        options: withConnection(),
        code: toSource(dedent`
          declare const client: { query(text: string): void };
          client.query("SELECT nope FROM member");
        `),
      },
      {
        name: "should leave a query whose text is built at runtime",
        options: withConnection(),
        code: toSource(dedent`
          declare function buildQuery(): string;
          dataSource.query(buildQuery());
        `),
      },
    ],
    invalid: [
      {
        name: "should report an unknown column where it is written",
        options: withConnection(),
        code: toSource('queryRunner.query("SELECT nope FROM member");'),
        errors: [{ messageId: "invalidQuery", line: 8, column: 27, endLine: 8, endColumn: 31 }],
      },
      {
        name: "should report a query held in a constant where it is used",
        options: withConnection(),
        code: toSource(dedent`
          const listNopes = "SELECT nope FROM member";
          dataSource.query(listNopes);
        `),
        errors: [{ messageId: "invalidQuery", line: 9, column: 18, endLine: 9, endColumn: 27 }],
      },
      {
        name: "should add the missing type",
        options: withConnection(),
        code: toSource('dataSource.query("SELECT id FROM member");'),
        output: toSource('dataSource.query<{ id: number }[]>("SELECT id FROM member");'),
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
      {
        name: "should fix a wrong type",
        options: withConnection(),
        code: toSource('manager.query<{ id: string }[]>("SELECT id FROM member");'),
        output: toSource('manager.query<{ id: number }[]>("SELECT id FROM member");'),
        errors: [{ messageId: "incorrectTypeAnnotations" }],
      },
      {
        name: "should fix a delete typed as rows only",
        options: withConnection(),
        code: toSource('manager.query<{ id: number }[]>("DELETE FROM member RETURNING id");'),
        output: toSource(
          'manager.query<[{ id: number }[], number]>("DELETE FROM member RETURNING id");',
        ),
        errors: [{ messageId: "incorrectTypeAnnotations" }],
      },
      {
        name: "should report rows expected from an update that returns none",
        options: withConnection(),
        code: toSource(`manager.query<{ id: number }[]>("UPDATE member SET name = 'x'");`),
        output: toSource(`manager.query<[unknown[], number]>("UPDATE member SET name = 'x'");`),
        errors: [{ messageId: "incorrectTypeAnnotations" }],
      },
      {
        name: "should report rows expected from an insert that returns none",
        options: withConnection(),
        code: toSource(`
          manager.query<{ id: number }[]>("INSERT INTO member (location) VALUES ('(1,2)')");
        `),
        output: toSource(`
          manager.query<unknown[]>("INSERT INTO member (location) VALUES ('(1,2)')");
        `),
        errors: [{ messageId: "incorrectTypeAnnotations" }],
      },
    ],
  });

  looseRuleTester.run("check-sql without strict mode", rules["check-sql"], {
    valid: [
      {
        name: "should accept a nullable column of deleted rows",
        options: withConnection(),
        code: toSource(dedent`
          manager.query<[{ name: string | null; id: number }[], number]>(
            "DELETE FROM member RETURNING id, name",
          );
        `),
      },
    ],
    invalid: [],
  });
});

function toSource(code: string) {
  return dedent`
    import { BaseEntity, type DataSource, type EntityManager, type QueryRunner, type Repository } from "typeorm";

    declare const dataSource: DataSource;
    declare const manager: EntityManager;
    declare const queryRunner: QueryRunner;
    declare const repository: Repository<{ id: number }>;

    ${code}
  `;
}
