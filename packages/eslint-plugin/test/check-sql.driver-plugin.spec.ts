import path from "node:path";
import { describe } from "vitest";
import {
  checkSqlRule,
  ruleTester,
  setupCheckSqlRuleTester,
} from "../src/rules/check-sql/check-sql.test-utils";

const { connections, withConnection, invalidQueryAt } = setupCheckSqlRuleTester();

const looseFixtureDir = path.resolve(__dirname, "../src/rules/ts-fixture-loose");

const driverConnection = {
  ...connections.base,
  keepAlive: false,
  targets: [],
  plugins: [
    { package: path.resolve(__dirname, "../src/rules/ts-fixture/driver-plugin.ts"), config: {} },
  ],
};

describe("check-sql", () => {
  ruleTester.run("values that a driver sends", checkSqlRule, {
    valid: [
      ...["object", "{ theme: string } & { size: number }"].map((type) => ({
        name: `should take ${type} as JSON`,
        options: withConnection(driverConnection),
        code: `db.run(\`UPDATE test_jsonb SET jsonb_col = $1\`, [value]); declare const value: ${type};`,
      })),
      {
        name: "should take a list of different objects as a list of JSON",
        options: withConnection(driverConnection),
        code: `
          declare const values: ({ team: string } | { member: number })[];
          db.run(\`UPDATE test_jsonb SET jsonb_col = to_jsonb($1)\`, [values]);
        `,
      },
      {
        name: "should take an empty list without strictNullChecks",
        options: withConnection(driverConnection),
        languageOptions: { parserOptions: { tsconfigRootDir: looseFixtureDir } },
        code: "db.run(`DELETE FROM member WHERE id = ANY($1)`, [[]]);",
      },
    ],
    invalid: [
      "{ theme: string } | { theme: string }[]",
      "[string, { theme: string }]",
      "() => object",
    ].map((type) => ({
      name: `should report ${type}, which is not always sent as JSON`,
      options: withConnection(driverConnection),
      code: `db.run(\`UPDATE test_jsonb SET jsonb_col = $1\`, [value]); declare const value: ${type};`,
      errors: [{ messageId: "invalidQuery" }],
    })),
  });

  ruleTester.run("a tag with a transform of its own", checkSqlRule, {
    valid: [
      {
        name: "should use it in place of the transform of the target",
        options: withConnection({
          ...driverConnection,
          targets: [{ tag: "rows", transform: "{type}" }],
        }),
        code: "rows<{ id: number }[]>`SELECT id FROM member`;",
      },
    ],
    invalid: [],
  });

  ruleTester.run("connections that a plugin chooses between", checkSqlRule, {
    valid: [],
    invalid: [
      {
        name: "should leave a query to a connection without the plugin",
        options: [{ connections: [driverConnection, driverConnection, connections.withTag] }],
        code: "sql`SELECT age FROM member`;",
        errors: [{ messageId: "invalidQuery" }],
      },
    ],
  });

  ruleTester.run("where an error of a query with values is reported", checkSqlRule, {
    valid: [],
    invalid: [
      invalidQueryAt({
        connection: driverConnection,
        code: 'db.run(`UPDATE ${"member"} SET id = $1`, [isActive]); declare const isActive: boolean;',
        error: `column "id" is of type integer but expression is of type boolean\nHint: You will need to rewrite or cast the expression.`,
        line: 1,
        columns: [37, 39],
      }),
      invalidQueryAt({
        connection: driverConnection,
        code: 'db.run(`SELECT id FROM member WHERE id = $1 AND age ${"ORDER BY id"}`, [id]); declare const id: number;',
        error: 'column "age" does not exist',
        line: 1,
        columns: [49, 52],
      }),
      invalidQueryAt({
        connection: driverConnection,
        code: 'db.run(`SELECT id FROM member WHERE id = $1 ${"AND first_name > 1"}`, [id]); declare const id: number;',
        error: `operator does not exist: text > integer\nHint: No operator matches the given name and argument types. You might need to add explicit type casts.`,
        line: 1,
        columns: [45, 68],
      }),
      invalidQueryAt({
        connection: driverConnection,
        code: 'db.run(`SELECT id FROM member ${"WHERE id = $1"} AND first_name > 1`, [id]); declare const id: number;',
        error: `operator does not exist: text > integer\nHint: No operator matches the given name and argument types. You might need to add explicit type casts.`,
        line: 1,
        columns: [65, 66],
      }),
    ],
  });
});
