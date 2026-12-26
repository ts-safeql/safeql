import { rules } from "@ts-safeql/eslint-plugin";
import { TestDatabaseProvisioner } from "@ts-safeql/test-utils";
import { createPluginRuleTester, usePluginTestDatabase } from "@ts-safeql/test-utils/rule-tester";
import dedent from "dedent";
import path from "path";
import { afterAll, describe } from "vitest";

const ruleTester = createPluginRuleTester(path.resolve(__dirname, "./ts-fixture"));

const typeormPlugin = { package: path.resolve(__dirname, "../src/index.ts"), config: {} };

const schema = dedent`
  CREATE TABLE member (
    id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
    first_name TEXT NOT NULL,
    last_name TEXT,
    settings JSONB,
    avatar BYTEA,
    tags TEXT[],
    created_at TIMESTAMPTZ,
    token UUID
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
        "check the sql tag of a data source, an entity manager, a repository and a query runner",
        dedent`
          dataSource.sql<{ id: number }[]>\`SELECT id FROM member WHERE id = \${id}\`;
          manager.sql<{ id: number }[]>\`SELECT id FROM member\`;
          repository.sql<{ id: number }[]>\`SELECT id FROM member\`;
          queryRunner.sql<{ id: number }[]>\`SELECT id FROM member\`;
        `,
      ),
      accept(
        "expect the rows and their count from an update",
        "dataSource.query<[{ id: number }[], number]>(\"UPDATE member SET first_name = 'a' RETURNING id\")",
      ),
      accept(
        "expect the rows and their count from a delete after a common table expression",
        dedent`
          dataSource.sql<[{ id: number }[], number]>\`
            WITH old (id) AS (SELECT id FROM member WHERE first_name = ')')
            DELETE FROM member WHERE id IN (SELECT id FROM old) RETURNING id
          \`;
        `,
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
          dataSource.sql<[never[], number]>\`UPDATE member SET last_name = \${name}\`;
        `,
      ),
      accept(
        "read the parts of an update's type however they are written",
        dedent`
          interface Member { name: string; id: number }
          type Changed = [Member[], number];
          const update = "UPDATE member SET last_name = 'x' RETURNING id, last_name AS name";
          dataSource.query<[Member[], number]>(update);
          dataSource.query<Changed>(update);
          dataSource.query<[rows: Member[], count: number]>(update);
          dataSource.query<[
            { id: number; name: string }[],
            number,
          ]>(update);
          dataSource.query<[unknown[],number]>("DELETE FROM member");
        `,
      ),
      accept(
        "expect only the rows from a merge",
        dedent`
          dataSource.query<unknown[]>(\`
            MERGE INTO member m USING (SELECT 1 AS id) s ON m.id = s.id
            WHEN MATCHED THEN UPDATE SET last_name = 'x'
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
        "accept values that match their parameters",
        'dataSource.query<{ id: number }[]>("SELECT id FROM member WHERE id = $1 AND first_name = $2", [id, name])',
      ),
      accept(
        "accept a string for an interval, which node-postgres returns as an object",
        'dataSource.query<{ id: number }[]>("SELECT id FROM member WHERE now() - created_at > $1", [name])',
      ),
      accept(
        "accept a string for a uuid, also when the query uses it twice",
        'dataSource.query<{ id: number }[]>("SELECT id FROM member WHERE token = $1 OR $1 = token AND id = $2", [name, id])',
      ),
      accept(
        "accept an object for a jsonb column, which node-postgres sends as JSON",
        'dataSource.query("UPDATE member SET settings = $1 WHERE id = $2", [{ theme: "dark" }, id])',
      ),
      accept(
        "accept bytes for a bytea column",
        dedent`
          declare const avatar: Uint8Array;
          declare const nextAvatar: Buffer | null;
          dataSource.query("UPDATE member SET avatar = $1", [avatar]);
          dataSource.query("UPDATE member SET avatar = $1", [nextAvatar]);
        `,
      ),
      accept(
        "accept an object, bytes and a list of objects in a sql tag",
        dedent`
          declare const avatar: Buffer;
          dataSource.sql\`UPDATE member SET settings = \${{ theme: "dark" }}, avatar = \${avatar}\`;
          dataSource.sql\`UPDATE member SET settings = to_jsonb(\${[{ theme: "dark" }]})\`;
        `,
      ),
      accept(
        "accept an optional value, which node-postgres sends as NULL",
        dedent`
          declare const member: { lastName?: string; settings?: { theme: string }; joined?: Date };
          dataSource.query("UPDATE member SET last_name = $1", [member.lastName]);
          dataSource.query("UPDATE member SET last_name = $1", [undefined]);
          dataSource.query("UPDATE member SET last_name = $1", [name ? name : undefined]);
          dataSource.query("UPDATE member SET settings = $1", [member.settings]);
          dataSource.query("UPDATE member SET created_at = $1", [member.joined]);
          dataSource.sql\`UPDATE member SET last_name = \${member.lastName}\`;
          dataSource.sql\`UPDATE member SET settings = \${member.settings}\`;
        `,
      ),
      accept(
        "read null in a sql tag as NULL, the way TypeORM sends it",
        dedent`
          dataSource.sql\`UPDATE member SET last_name = \${null} WHERE id = \${id}\`;
          dataSource.sql<{ id: number }[]>\`SELECT id FROM member WHERE \${null} IS NULL OR id = \${id}\`;
        `,
      ),
      accept(
        "accept an empty list for an array of any type",
        dedent`
          dataSource.query("UPDATE member SET tags = $1", [[]]);
          dataSource.query("UPDATE member SET tags = $1", [name ? [name] : []]);
          dataSource.query<{ id: number }[]>("SELECT id FROM member WHERE id = ANY($1)", [[]]);
          dataSource.sql\`UPDATE member SET tags = \${[]}\`;
        `,
      ),
      accept(
        "accept a constant number wherever a number fits",
        dedent`
          const delta = -1 as const;
          dataSource.query<{ id: number }[]>("SELECT id FROM member WHERE id = (10-$1)", [delta]);
          dataSource.query<{ id: number }[]>("SELECT id FROM member ORDER BY $1", [delta]);
          dataSource.query<{ id: number }[]>("SELECT id FROM member WHERE first_name = $1::text", [delta]);
          dataSource.sql<{ id: number }[]>\`SELECT id FROM member ORDER BY \${2}\`;
        `,
      ),
      accept(
        "read a placeholder used twice as one parameter",
        dedent`
          dataSource.query<{ day: Date | null }[]>(
            "SELECT date_trunc($1, created_at) AS day FROM member GROUP BY date_trunc($1, created_at)",
            [name],
          );
          dataSource.query<{ id: number }[]>(
            "SELECT id FROM member WHERE (first_name = $1 OR $1 IS NULL)",
            [name],
          );
          dataSource.query<{ next: number }[]>(
            "SELECT DISTINCT id + $1 AS next FROM member ORDER BY id + $1",
            [id],
          );
        `,
      ),
      accept(
        "read a placeholder after an escaped quote",
        String.raw`dataSource.query<{ id: number }[]>("SELECT id FROM member WHERE first_name <> E'\\'' AND id = $1", [id])`,
      ),
      accept(
        "read a placeholder after a nested comment",
        'dataSource.query<{ id: number }[]>("SELECT id /* a /* nested $2 */ comment $2 */ FROM member WHERE id = $1", [id])',
      ),
      accept(
        "leave several statements without values, which node-postgres runs in one go",
        `queryRunner.query("UPDATE member SET last_name = NULL; UPDATE member SET first_name = 'a'")`,
      ),
      accept(
        "read a query held in a constant",
        dedent`
          const findById = "SELECT id FROM member WHERE id = $1";
          dataSource.query<{ id: number }[]>(findById, [id]);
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
      accept(
        "leave a sql tag that runs a function value, which TypeORM expands at runtime",
        dedent`
          declare const ids: number[];
          dataSource.sql\`SELECT nope FROM member WHERE id IN (\${() => ids})\`;
        `,
      ),
    ],
    invalid: [
      {
        name: "should report fewer values than parameters",
        options: withConnection(),
        code: toSource(
          'dataSource.query<{ id: number }[]>("SELECT id FROM member WHERE id = $1 AND first_name = $2", [id]);',
        ),
        errors: [{ messageId: "invalidQuery" }],
      },
      {
        name: "should report more values than parameters",
        options: withConnection(),
        code: toSource(
          'dataSource.query<{ id: number }[]>("SELECT id FROM member WHERE id = $1", [id, name]);',
        ),
        errors: [{ messageId: "invalidQuery" }],
      },
      {
        name: "should check values that are cast to another type",
        options: withConnection(),
        code: toSource(
          'dataSource.query<{ id: number }[]>("SELECT id FROM member WHERE id = $1", [] as unknown[]);',
        ),
        errors: [{ messageId: "invalidQuery" }],
      },
      {
        name: "should report a value that no parameter uses",
        options: withConnection(),
        code: toSource('dataSource.query("SELECT id FROM member WHERE id = $2", [name, id]);'),
        errors: [{ messageId: "invalidQuery", line: 10 }],
      },
      {
        name: "should report a constant string whose type PostgreSQL cannot tell",
        options: withConnection(),
        code: toSource(dedent`
          const key = "name";
          dataSource.query("SELECT jsonb_build_object($1, first_name) FROM member", [key]);
          dataSource.sql\`SELECT jsonb_build_object(\${key}, first_name) FROM member\`;
        `),
        errors: [
          { messageId: "invalidQuery", line: 11 },
          { messageId: "invalidQuery", line: 12 },
        ],
      },
      {
        name: "should report $0, since parameters start at $1",
        options: withConnection(),
        code: toSource('dataSource.query("SELECT id FROM member WHERE id IN ($0, $1)", [id]);'),
        errors: [{ messageId: "invalidQuery", line: 10 }],
      },
      {
        name: "should report an unknown column where it is written",
        options: withConnection(),
        code: toSource('dataSource.query("SELECT nope FROM member");'),
        errors: [{ messageId: "invalidQuery", line: 10, column: 26, endLine: 10, endColumn: 30 }],
      },
      {
        name: "should report a value whose type does not fit its parameter",
        options: withConnection(),
        code: toSource('dataSource.query("SELECT id FROM member WHERE first_name = $1", [id]);'),
        errors: [{ messageId: "invalidQuery", line: 10 }],
      },
      {
        name: "should report an optional value whose type does not fit, or that a column does not take",
        options: withConnection(),
        code: toSource(dedent`
          declare const member: { id?: number; name?: string };
          dataSource.query("SELECT id FROM member WHERE first_name = $1", [member.id]);
          dataSource.query("INSERT INTO member (first_name) VALUES ($1)", [member.name]);
          dataSource.sql\`INSERT INTO member (first_name) VALUES (\${member.name})\`;
        `),
        errors: [
          { messageId: "invalidQuery", line: 11 },
          { messageId: "invalidQuery", line: 12 },
          { messageId: "invalidQuery", line: 13 },
        ],
      },
      {
        name: "should report an operator between two parameters where it is written",
        options: withConnection(),
        code: toSource('dataSource.query("SELECT id FROM member WHERE id = $1 + $2", [id, id]);'),
        errors: [{ messageId: "invalidQuery", line: 10, column: 55 }],
      },
      {
        name: "should report an unclosed string",
        options: withConnection(),
        code: toSource(`dataSource.query("SELECT id FROM member WHERE first_name = 'a");`),
        errors: [{ messageId: "invalidQuery", line: 10 }],
      },
      {
        name: "should report a promise, which node-postgres does not wait for",
        options: withConnection(),
        code: toSource(dedent`
          declare const pendingId: Promise<number>;
          dataSource.query("SELECT id FROM member WHERE id = $1", [pendingId]);
          dataSource.query("UPDATE member SET settings = $1", [pendingId]);
        `),
        errors: [
          { messageId: "invalidQuery", line: 11 },
          { messageId: "invalidQuery", line: 12 },
        ],
      },
      {
        name: "should report an object for an integer column",
        options: withConnection(),
        code: toSource('dataSource.query("SELECT id FROM member WHERE id = $1", [{ id }]);'),
        errors: [{ messageId: "invalidQuery", line: 10 }],
      },
      {
        name: "should check an object with the type its override gives it",
        options: withConnection({
          overrides: { types: { timestamptz: { parameter: "Instant", return: "Instant" } } },
        }),
        code: toSource(dedent`
          declare class Instant { readonly epoch: number }
          declare const now: Instant;
          dataSource.query("UPDATE member SET created_at = $1", [now]);
          dataSource.query("UPDATE member SET settings = $1", [now]);
          declare const nowOrSettings: Instant | { theme: string };
          dataSource.query("UPDATE member SET settings = $1", [nowOrSettings]);
        `),
        errors: [
          { messageId: "invalidQuery", line: 13 },
          { messageId: "invalidQuery", line: 15 },
        ],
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
        name: "should fix a type with more parts than an update returns",
        options: withConnection(),
        code: toSource('dataSource.query<[string, unknown[], number]>("DELETE FROM member");'),
        output: toSource('dataSource.query<[unknown[], number]>("DELETE FROM member");'),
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
      {
        name: "should report a sql tag once when the connection also has targets",
        options: withConnection({ targets: [{ tag: "*.sql" }, { wrapper: "client.query" }] }),
        code: toSource("dataSource.sql<{ id: string }[]>`SELECT id FROM member`;"),
        output: toSource("dataSource.sql<{ id: number }[]>`SELECT id FROM member`;"),
        errors: [{ messageId: "incorrectTypeAnnotations" }],
      },
      {
        name: "should check the sql tag of an entity manager, a repository and a query runner",
        options: withConnection(),
        code: toSource(dedent`
          manager.sql\`SELECT nope FROM member\`;
          repository.sql\`SELECT nope FROM member\`;
          queryRunner.sql\`SELECT nope FROM member\`;
        `),
        errors: [
          { messageId: "invalidQuery", line: 10 },
          { messageId: "invalidQuery", line: 11 },
          { messageId: "invalidQuery", line: 12 },
        ],
      },
      {
        name: "should fix the type of a sql tag",
        options: withConnection(),
        code: toSource("dataSource.sql<{ id: number }>`SELECT id FROM member`;"),
        output: toSource("dataSource.sql<{ id: number }[]>`SELECT id FROM member`;"),
        errors: [{ messageId: "incorrectTypeAnnotations" }],
      },
    ],
  });

  const SQL_TAG =
    "declare function SQL(text: TemplateStringsArray, ...values: unknown[]): [string, unknown[]];";

  const toTagSource = (code: string) => toSource(`${SQL_TAG}\n${code}`);
  const WRAPPER = { wrapper: "*.query", maxDepth: 2 };

  ruleTester.run("check-sql on a tag of the project inside query()", rules["check-sql"], {
    valid: [
      {
        name: "should expect what query() returns for each kind of statement",
        options: withConnection({ targets: [WRAPPER] }),
        code: toTagSource(dedent`
          dataSource.query<{ id: number }[]>(...SQL\`SELECT id FROM member\`);
          dataSource.query<[{ id: number }[], number]>(...SQL\`UPDATE member SET last_name = NULL RETURNING id\`);
          dataSource.query<[unknown[], number]>(...SQL\`DELETE FROM member\`);
          dataSource.query(...SQL\`DELETE FROM member\`);
        `),
      },
      {
        name: "should expect the same from the query() of a class that wraps the data source",
        options: withConnection({ targets: [WRAPPER] }),
        code: toTagSource(dedent`
          declare class ReadDataSource { query<T>(text: string, values?: unknown[]): Promise<T> }
          declare const reader: ReadDataSource;
          reader.query<{ id: number }[]>(...SQL\`SELECT id FROM member\`);
          reader.query<[{ id: number }[], number]>(...SQL\`DELETE FROM member RETURNING id\`);
        `),
      },
      {
        name: "should expect no type from a query runner's query, which has no type parameter",
        options: withConnection({ targets: [WRAPPER] }),
        code: toTagSource("queryRunner.query(...SQL`SELECT id FROM member`);"),
      },
      {
        name: "should put the transform of the target first",
        options: withConnection({ targets: [{ ...WRAPPER, transform: "{type}" }] }),
        code: toTagSource("dataSource.query<{ id: number }>(...SQL`SELECT id FROM member`);"),
      },
    ],
    invalid: [
      {
        name: "should fix an update typed as rows only",
        options: withConnection({ targets: [WRAPPER] }),
        code: toTagSource(
          "dataSource.query<{ id: number }[]>(...SQL`DELETE FROM member RETURNING id`);",
        ),
        output: toTagSource(
          "dataSource.query<[{ id: number }[], number]>(...SQL`DELETE FROM member RETURNING id`);",
        ),
        errors: [{ messageId: "incorrectTypeAnnotations" }],
      },
      {
        name: "should report an unknown column of a query runner's query",
        options: withConnection({ targets: [WRAPPER] }),
        code: toTagSource("queryRunner.query(...SQL`SELECT nope FROM member`);"),
        errors: [{ messageId: "invalidQuery" }],
      },
    ],
  });

  ruleTester.run("check-sql next to a tag target of the project", rules["check-sql"], {
    valid: [
      {
        name: "should leave the types of a sql tag that a target names",
        options: withConnection({ targets: [{ tag: "*.sql", skipTypeAnnotations: true }] }),
        code: toSource("dataSource.sql<{ id: string }[]>`SELECT id FROM member`;"),
      },
      {
        name: "should name the columns of a sql tag as the database does",
        options: withConnection({ targets: [{ tag: "SQL", fieldTransform: "camel" }] }),
        code: toSource("dataSource.sql<{ first_name: string }[]>`SELECT first_name FROM member`;"),
      },
    ],
    invalid: [
      {
        name: "should check the types of a sql tag that no target names",
        options: withConnection({ targets: [{ tag: "SQL", skipTypeAnnotations: true }] }),
        code: toSource("dataSource.sql<{ id: string }[]>`SELECT id FROM member`;"),
        output: toSource("dataSource.sql<{ id: number }[]>`SELECT id FROM member`;"),
        errors: [{ messageId: "incorrectTypeAnnotations" }],
      },
    ],
  });
});

describe("TypeORM raw SQL in a project with .sql migrations", () => {
  const provisioner = new TestDatabaseProvisioner();
  const databaseName = provisioner.generateDatabaseName();

  const connections = {
    connectionUrl: provisioner.serverUrl,
    databaseName,
    migrationsDir: path.resolve(__dirname, "./sql-migrations"),
    plugins: [typeormPlugin],
  };

  afterAll(() => provisioner.removeDatabase(databaseName));

  ruleTester.run("check-sql", rules["check-sql"], {
    valid: [
      {
        name: "should check a query against them",
        options: [{ connections }],
        code: toSource('dataSource.query<{ id: number }[]>("SELECT id FROM member");'),
      },
    ],
    invalid: [
      {
        name: "should report a column they do not create",
        options: [{ connections }],
        code: toSource('dataSource.query("SELECT nope FROM member");'),
        errors: [{ messageId: "invalidQuery" }],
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
