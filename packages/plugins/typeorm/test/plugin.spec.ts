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
    location POINT NOT NULL,
    settings JSONB,
    joined_at TIMESTAMPTZ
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
        name: "should accept values of the types their columns take",
        options: withConnection(),
        code: toSource(dedent`
          declare const changes: { name?: string; settings: { theme: string }; joinedAt: Date | null };
          dataSource.query(
            "UPDATE member SET name = $1, settings = $2, joined_at = $3 WHERE id = $4",
            [changes.name, changes.settings, changes.joinedAt, 1],
          );
          dataSource.query("UPDATE member SET settings = $1", [JSON.stringify(changes.settings)]);
          dataSource.query<{ id: number }[]>("SELECT id FROM member WHERE id = ANY($1)", [[1, 2]]);
          dataSource.query<{ a: number; b: number }[]>("SELECT $1::int AS a, $1 AS b", ["1"]);
        `),
      },
      {
        name: "should accept a value of an unknown type",
        options: withConnection(),
        code: toSource(dedent`
          declare const row: any;
          dataSource.query("UPDATE member SET joined_at = $1 WHERE id = $2", [row.joinedAt, row.id]);
        `),
      },
      {
        name: "should read a value that the query uses twice as one",
        options: withConnection(),
        code: toSource(dedent`
          declare const unit: string;
          dataSource.query<{ joined: Date | null }[]>(\`
            SELECT date_trunc($1, joined_at) AS joined FROM member GROUP BY date_trunc($1, joined_at)
          \`, [unit]);
        `),
      },
      {
        name: "should count the values after a string with an escaped quote",
        options: withConnection(),
        code: toSource(dedent`
          declare const id: number;
          dataSource.query(\`UPDATE member SET name = E'it\\'s $2' WHERE id = $1\`, [id]);
        `),
      },
      {
        name: "should leave values built at runtime",
        options: withConnection(),
        code: toSource(dedent`
          declare const values: unknown[];
          dataSource.query<{ id: number }[]>("SELECT id FROM member WHERE id = $1", values);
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
        name: "should report an unknown column right after an escape",
        options: withConnection(),
        code: [toSource(""), String.raw`queryRunner.query("SELECT id,\nnope FROM member");`].join(
          "\n",
        ),
        errors: [{ messageId: "invalidQuery", line: 7, column: 32, endLine: 7, endColumn: 36 }],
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
        name: "should report a stray parenthesis where it is written",
        options: withConnection(),
        code: toSource('queryRunner.query("SELECT id FROM member WHERE id = 1)");'),
        errors: [{ messageId: "invalidQuery", line: 8, column: 54, endLine: 8, endColumn: 55 }],
      },
      {
        name: "should report a constant that ends too early where it is used",
        options: withConnection(),
        code: toSource(dedent`
          const unfinished = "SELECT id FROM";
          dataSource.query(unfinished);
        `),
        errors: [{ messageId: "invalidQuery", line: 9, column: 18, endLine: 9, endColumn: 28 }],
      },
      {
        name: "should report a value whose type its column does not take",
        options: withConnection(),
        code: toSource(dedent`
          declare const joinedAt: Date;
          dataSource.query("DELETE FROM member WHERE id = $1", [joinedAt]);
        `),
        errors: [{ messageId: "invalidQuery", line: 9, column: 47 }],
      },
      {
        name: "should report an optional value whose type its column does not take",
        options: withConnection(),
        code: toSource(dedent`
          declare const name: string | undefined;
          dataSource.query("DELETE FROM member WHERE id = $1", [name]);
        `),
        errors: [{ messageId: "invalidQuery", line: 9, column: 47 }],
      },
      {
        name: "should report a value whose type PostgreSQL cannot tell",
        options: withConnection(),
        code: toSource(dedent`
          declare const at: Date;
          dataSource.query<{ day: Date }[]>("SELECT date_trunc('day', $1) AS day", [at]);
        `),
        errors: [{ messageId: "invalidQuery", line: 9, column: 43 }],
      },
      {
        name: "should report a value the query does not use",
        options: withConnection(),
        code: toSource('dataSource.query("UPDATE member SET name = $2", ["a", "b"]);'),
        errors: [{ messageId: "invalidQuery" }],
      },
      {
        name: "should report null for a column that is never null",
        options: withConnection(),
        code: toSource('dataSource.query("INSERT INTO member (location) VALUES ($1)", [null]);'),
        errors: [{ messageId: "invalidQuery", line: 8, column: 57 }],
      },
      {
        name: "should report a missing value",
        options: withConnection(),
        code: toSource('dataSource.query("DELETE FROM member WHERE id = $1 AND name = $2", [1]);'),
        errors: [
          {
            messageId: "invalidQuery",
            data: { error: "Number of values (1) does not match the query's parameters (2)" },
          },
        ],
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

describe("the sql tag", () => {
  const withConnection = usePluginTestDatabase({ plugins: [typeormPlugin], schema });

  ruleTester.run("check-sql", rules["check-sql"], {
    valid: [
      {
        name: "should accept the rows of a data source, a manager and a repository",
        options: withConnection(),
        code: toSource(dedent`
          declare const id: number;
          dataSource.sql<{ name: string | null }[]>\`SELECT name FROM member WHERE id = \${id}\`;
          manager.sql<[{ id: number }[], number]>\`DELETE FROM member RETURNING id\`;
          repository.sql\`UPDATE member SET settings = \${{ theme: "dark" }}, name = \${null}\`;
          queryRunner.sql\`DELETE FROM member WHERE name IS \${null}\`;
        `),
      },
      {
        name: "should leave a query with a function, which can return SQL",
        options: withConnection(),
        code: toSource(dedent`
          declare const ids: number[];
          declare const table: string | (() => string);
          dataSource.sql\`SELECT id FROM member WHERE id IN (\${() => ids})\`;
          dataSource.sql\`SELECT id FROM \${table}\`;
        `),
      },
    ],
    invalid: [
      {
        name: "should report a value whose type its column does not take",
        options: withConnection(),
        code: toSource(dedent`
          declare const name: string;
          dataSource.sql\`DELETE FROM member WHERE id = \${name}\`;
        `),
        errors: [{ messageId: "invalidQuery", line: 9 }],
      },
      {
        name: "should report a date whose type PostgreSQL can't tell, since TypeORM doesn't send it",
        options: withConnection(),
        code: toSource(dedent`
          declare const at: Date;
          dataSource.sql<{ day: Date | null }[]>\`SELECT date_trunc('day', \${at}) AS day\`;
        `),
        errors: [{ messageId: "invalidQuery", line: 9 }],
      },
      {
        name: "should add the missing type",
        options: withConnection(),
        code: toSource("dataSource.sql`SELECT id FROM member`;"),
        output: toSource("dataSource.sql<{ id: number }[]>`SELECT id FROM member`;"),
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
    ],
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
