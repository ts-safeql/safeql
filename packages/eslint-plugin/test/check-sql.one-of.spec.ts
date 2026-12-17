import { normalizeIndent } from "@ts-safeql/shared";
import {
  checkSqlRule,
  ruleTester,
  setupCheckSqlRuleTester,
} from "../src/rules/check-sql/check-sql.test-utils";
import { describe } from "vitest";

const { connections, databaseUrl, withConnection } = setupCheckSqlRuleTester();

describe("check-sql", () => {
  ruleTester.run("one-of transformation", checkSqlRule, {
    valid: [
      {
        name: "control (select where)",
        options: withConnection(connections.withTag),
        code: normalizeIndent`
          function union(cert: "owner" | "admin", cert2: "editor" | "contributor") {
            return sql\`SELECT FROM member WHERE role = \${cert}\`
          }
        `,
      },
      {
        name: "control (update set)",
        options: withConnection(connections.withTag),
        code: normalizeIndent`
          function union(cert: "owner" | "admin", cert2: "editor" | "contributor") {
            return sql\`UPDATE member SET role = \${cert}::role WHERE id = 1\`
          }
        `,
      },
      {
        name: "join context",
        options: withConnection(connections.withTag),
        code: normalizeIndent`
          function joinTest(cert: "owner" | "admin") {
            return sql\`SELECT FROM member c JOIN role_metadata ct ON c.role = \${cert}\`
          }
        `,
      },
      {
        name: "case context",
        options: withConnection(connections.withTag),
        code: normalizeIndent`
          function caseTest(cert: "owner" | "admin") {
            return sql<{ is_certified: number }>\`
              SELECT CASE WHEN role = \${cert} THEN 1 ELSE 0 END AS is_certified
              FROM member
            \`
          }
        `,
      },
      {
        name: "having context",
        options: withConnection(connections.withTag),
        code: normalizeIndent`
          function havingTest(cert: "owner" | "admin") {
            return sql\`SELECT FROM member GROUP BY role HAVING role = \${cert}\`
          }
        `,
      },
      {
        name: "returning context",
        options: withConnection(connections.withTag),
        code: normalizeIndent`
          function returningTest(cert: "owner" | "admin") {
            return sql<{ one_of: boolean }>\`
              UPDATE member
              SET id = DEFAULT
              WHERE FALSE
              RETURNING role = \${cert} AS one_of\`
          }
        `,
      },
      {
        name: "a union that can be null gives a nullable comparison",
        options: withConnection(connections.withTag),
        code: normalizeIndent`
          function nullableTest(name: "Ada" | "Grace" | null) {
            return sql<{ same: boolean | null }>\`SELECT first_name = \${name} AS same FROM member\`
          }
        `,
      },
      {
        name: "an inequality with an enum column",
        options: withConnection(connections.withTag),
        code: normalizeIndent`
          function inequalityTest(cert: "owner" | "admin") {
            return [
              sql<{ id: number }>\`SELECT id FROM member WHERE role != \${cert}\`,
              sql<{ id: number }>\`SELECT id FROM member WHERE role <> \${cert}\`,
            ];
          }
        `,
      },
      {
        name: "an ordered comparison with a text column",
        options: withConnection(connections.withTag),
        code: normalizeIndent`
          function orderTest(name: "Ada" | "Grace") {
            return sql<{ later: boolean }>\`SELECT first_name >= \${name} AS later FROM member\`
          }
        `,
      },
      {
        name: "comparisons written without spaces",
        options: withConnection(connections.withTag),
        code: normalizeIndent`
          function compactTest(cert: "owner" | "admin") {
            return [
              sql<{ id: number }>\`SELECT id FROM member WHERE role=\${cert}\`,
              sql<{ id: number }>\`SELECT id FROM member WHERE role<>\${cert}\`,
            ];
          }
        `,
      },
      {
        name: "a parameter that continues with a cast, an operator or a collation",
        options: withConnection(connections.withTag),
        code: normalizeIndent`
          function continuedTest(name: "Ada" | "Grace") {
            return [
              sql<{ id: number }>\`SELECT id FROM member WHERE first_name = \${name}::text\`,
              sql<{ id: number }>\`SELECT id FROM member WHERE first_name <> \${name}::text\`,
              sql<{ id: number }>\`SELECT id FROM member WHERE first_name = \${name} || 'x'\`,
              sql<{ id: number }>\`SELECT id FROM member WHERE first_name = \${name} COLLATE "C"\`,
            ];
          }
        `,
      },
      {
        name: "a parameter in a list, in brackets, before an alias and before another condition",
        options: withConnection(connections.withTag),
        code: normalizeIndent`
          function endedTest(cert: "owner" | "admin") {
            return [
              sql<{ own: boolean; id: number }>\`SELECT role = \${cert} AS own, id FROM member\`,
              sql<{ own: boolean }>\`SELECT role = \${cert} "own" FROM member\`,
              sql<{ own: boolean[] }>\`SELECT ARRAY[role = \${cert}] AS own FROM member\`,
              sql<{ id: number }>\`SELECT id FROM member WHERE (role = \${cert}) AND id > 1\`,
              sql<{ id: number }>\`SELECT id FROM member WHERE role = \${cert} AND id > 1\`,
            ];
          }
        `,
      },
      {
        name: "a value compared with an enum column in any other way",
        options: withConnection(connections.withTag),
        code: normalizeIndent`
          function comparedTest(cert: "owner" | "admin", id: number) {
            return [
              sql<{ id: number }>\`SELECT id FROM member WHERE role >= \${cert}\`,
              sql<{ id: number }>\`SELECT id FROM member WHERE \${cert} = role\`,
              sql<{ id: number }>\`SELECT id FROM member WHERE role = (\${cert})\`,
              sql<{ id: number }>\`SELECT id FROM member WHERE role = /* cert */ \${cert}\`,
              sql<{ id: number }>\`SELECT id FROM member WHERE role IN (\${cert}, 'owner')\`,
              sql<{ id: number }>\`SELECT id FROM member WHERE role IS DISTINCT FROM \${cert}\`,
              sql<{ id: number }>\`SELECT id FROM member WHERE (role, id) = (\${cert}, \${id})\`,
              sql<{ is: number }>\`SELECT CASE role WHEN \${cert} THEN 1 ELSE 0 END AS is FROM member\`,
            ];
          }
        `,
      },
      {
        name: "a value written to an enum column",
        options: withConnection(connections.withTag),
        code: normalizeIndent`
          function writtenTest(cert: "owner" | "admin") {
            return sql\`UPDATE member SET role = \${cert} WHERE id = 1\`
          }
        `,
      },
      {
        name: "a list of values and a value picked by a condition",
        options: withConnection(connections.withTag),
        code: normalizeIndent`
          function listTest(certs: ("owner" | "admin")[], isOwner: boolean) {
            return [
              sql<{ id: number }>\`SELECT id FROM member WHERE role = ANY(\${certs})\`,
              sql<{ id: number }>\`SELECT id FROM member WHERE role = ANY(\${certs}::role[])\`,
              sql<{ id: number }>\`SELECT id FROM member WHERE role = \${isOwner ? "owner" : "admin"}\`,
            ];
          }
        `,
      },
      {
        name: "a parameter before a comment and a cast, an operator or a collation",
        options: withConnection(connections.withTag),
        code: normalizeIndent`
          function commentedTest(name: "Ada" | "Grace") {
            return [
              sql<{ id: number }>\`SELECT id FROM member WHERE first_name = \${name} /* c */ ::text\`,
              sql<{ id: number }>\`SELECT id FROM member WHERE first_name = \${name} /* c */ || 'x'\`,
              sql<{ id: number }>\`SELECT id FROM member WHERE first_name = \${name} /* c */ COLLATE "C"\`,
            ];
          }
        `,
      },
      {
        name: "a generated union with more values than a result can have columns",
        options: withConnection(connections.withTag),
        code: normalizeIndent`
          function generatedTest(id: ${Array.from({ length: 1700 }, (_, id) => `"${id}"`).join(" | ")}) {
            return sql<{ id: number }>\`SELECT id FROM member WHERE id = \${id}\`
          }
        `,
      },
      {
        name: "a value with a backslash on a server that reads backslashes as escapes",
        options: withConnection(connections.withTag, {
          databaseUrl: `${databaseUrl}?standard_conforming_strings=off`,
        }),
        code: normalizeIndent`
          type Doc = '{"a":"\\\\n"}' | "{}";
          function escapedTest(doc: Doc) {
            return sql<{ is: boolean }>\`SELECT \${doc} = '{}'::jsonb AS is\`
          }
        `,
      },
      {
        name: "a string literal that holds an apostrophe",
        options: withConnection(connections.withTag),
        code: normalizeIndent`
          const author = "O'Brien";
          sql<{ author: "O'Brien" }>\`SELECT \${author}::text AS author\`;
        `,
      },
    ],
    invalid: [
      {
        name: "values the column's type does not have, wherever they are written",
        options: withConnection(connections.withTag),
        code: normalizeIndent`
          function wrongTest(cert: "owner" | "nobody", certs: ("owner" | "nobody")[], day: "now" | "someday") {
            return [
              sql<{ id: number }>\`SELECT id FROM member WHERE \${cert} = role\`,
              sql<{ id: number }>\`SELECT id FROM member WHERE role = ANY(\${certs})\`,
              sql\`UPDATE member SET role = \${cert} WHERE id = 1\`,
              sql<{ id: number }>\`SELECT id FROM member WHERE id = \${cert}\`,
              sql<{ late: boolean }>\`SELECT now() > \${day} AS late\`,
            ];
          }
        `,
        errors: [
          {
            messageId: "invalidQuery",
            line: 3,
            data: { error: 'invalid input value for enum role: "nobody"' },
          },
          {
            messageId: "invalidQuery",
            line: 4,
            data: { error: 'invalid input value for enum role: "nobody"' },
          },
          {
            messageId: "invalidQuery",
            line: 5,
            data: { error: 'invalid input value for enum role: "nobody"' },
          },
          {
            messageId: "invalidQuery",
            line: 6,
            data: { error: 'invalid input syntax for type integer: "owner"' },
          },
          {
            messageId: "invalidQuery",
            line: 7,
            data: { error: 'invalid input syntax for type timestamp with time zone: "someday"' },
          },
        ],
      },
      {
        name: "a list where one value is expected",
        options: withConnection(connections.withTag),
        code: normalizeIndent`
          function listTest(names: ("Ada" | "Grace")[]) {
            return sql<{ id: number }>\`SELECT id FROM member WHERE first_name = \${names}\`
          }
        `,
        errors: [{ messageId: "invalidQuery" }],
      },
      {
        name: "a parameter PostgreSQL cannot give a type",
        options: withConnection(connections.withTag),
        code: normalizeIndent`
          function untypedTest(cert: "owner" | "admin" | null) {
            return sql<{ id: number }>\`SELECT id FROM member WHERE \${cert} IS NULL\`
          }
        `,
        errors: [{ messageId: "invalidQuery" }],
      },
      {
        name: "an inequality with a value the enum does not have",
        options: withConnection(connections.withTag),
        code: normalizeIndent`
          function typoTest(cert: "owner" | "nobody") {
            return sql<{ id: number }>\`SELECT id FROM member WHERE role != \${cert}\`
          }
        `,
        errors: [{ messageId: "invalidQuery" }],
      },
    ],
  });
});
