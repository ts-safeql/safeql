import { normalizeIndent } from "@ts-safeql/shared";
import {
  checkSqlRule,
  ruleTester,
  setupCheckSqlRuleTester,
} from "../src/rules/check-sql/check-sql.test-utils";
import { describe } from "vitest";

const { connections, withConnection, invalidQueryAt } = setupCheckSqlRuleTester();

describe("check-sql", () => {
  ruleTester.run("a value that can be null written into a NOT NULL column", checkSqlRule, {
    valid: [
      {
        name: "should accept a value that cannot be null",
        options: withConnection(connections.withTag),
        code: normalizeIndent`
          function run(name: string) {
            return sql\`INSERT INTO team (name) VALUES (\${name})\`;
          }
        `,
      },
      {
        name: "should accept a value whose nullability TypeScript does not know",
        options: withConnection(connections.withTag),
        code: normalizeIndent`
          function run(name: any) {
            return sql\`INSERT INTO team (name) VALUES (\${name})\`;
          }
        `,
      },
      {
        name: "should accept a value that can be null in a column that accepts NULL",
        options: withConnection(connections.withTag),
        code: normalizeIndent`
          function run(name: string | null, id: number) {
            return sql\`UPDATE member SET middle_name = \${name} WHERE id = \${id}\`;
          }
        `,
      },
      {
        name: "should accept a value the query replaces when it is null",
        options: withConnection(connections.withTag),
        code: normalizeIndent`
          function run(name: string | null) {
            return sql\`INSERT INTO team (name) VALUES (coalesce(\${name}, 'core'))\`;
          }
        `,
      },
    ],
    invalid: [
      {
        ...invalidQueryAt({
          code: normalizeIndent`
            function run(name: string | null) {
              return sql\`INSERT INTO team (name) VALUES (\${name})\`;
            }
          `,
          error: buildError("name", "team"),
          line: 2,
          columns: [46, 53],
        }),
        name: "should report a value that can be null in an INSERT",
      },
      {
        ...invalidQueryAt({
          code: normalizeIndent`
            function run(name: string | null, id: number) {
              return sql\`UPDATE member SET first_name = \${name} WHERE id = \${id}\`;
            }
          `,
          error: buildError("first_name", "member"),
          line: 2,
          columns: [45, 52],
        }),
        name: "should report a value that can be null in an UPDATE",
      },
      {
        ...invalidQueryAt({
          code: normalizeIndent`
            function run(name: string | null) {
              return sql\`INSERT INTO team (name) VALUES (\${name}::text)\`;
            }
          `,
          error: buildError("name", "team"),
          line: 2,
          columns: [46, 53],
        }),
        name: "should report a value the query casts, since a cast keeps NULL",
      },
      {
        ...invalidQueryAt({
          code: normalizeIndent`
            function run(flag: boolean | null, id: number) {
              return sql\`UPDATE all_types SET boolean_column = \${flag} WHERE id = \${id}\`;
            }
          `,
          error: buildError("boolean_column", "all_types"),
          line: 2,
          columns: [52, 59],
        }),
        name: "should report a value sent with its type",
      },
      {
        ...invalidQueryAt({
          code: normalizeIndent`
            function run(memberId: number, teamId: number | null) {
              return sql\`
                INSERT INTO member_team (member_id, team_id) VALUES (\${memberId}, \${teamId})
                ON CONFLICT (id) DO UPDATE SET team_id = EXCLUDED.team_id
              \`;
            }
          `,
          error: buildError("team_id", "member_team"),
          line: 3,
          columns: [71, 80],
        }),
        name: "should report a value that can be null in an upsert",
      },
      {
        ...invalidQueryAt({
          code: normalizeIndent`
            function run(teamId: number | null) {
              return sql\`INSERT INTO member_team (member_id, team_id) VALUES (\${1}, \${teamId})\`;
            }
          `,
          error: buildError("team_id", "member_team"),
          line: 2,
          columns: [73, 82],
        }),
        name: "should point at the value after a value written into the query as text",
      },
    ],
  });
});

function buildError(column: string, relation: string) {
  const hint = "PostgreSQL prepares this statement but refuses it when this value is null (23502).";
  return `null value in column "${column}" of relation "${relation}" violates not-null constraint\nHint: ${hint}`;
}
