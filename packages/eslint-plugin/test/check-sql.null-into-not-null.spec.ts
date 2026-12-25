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
      {
        name: "should accept an UPDATE whose WHERE matches no row when the value is null",
        options: withConnection(connections.withTag),
        code: normalizeIndent`
          function run(name: string | null, id: number) {
            return sql\`UPDATE member SET first_name = \${name} WHERE id = \${id} AND \${name}::text IS NOT NULL\`;
          }
        `,
      },
      {
        name: "should accept an UPDATE whose WHERE skips a null value after non-English text",
        options: withConnection(connections.withTag),
        code: normalizeIndent`
          function run(name: string | null) {
            return sql\`UPDATE member SET first_name = \${name} WHERE last_name = 'Müller' AND \${name}::text IS NOT NULL\`;
          }
        `,
      },
      {
        name: "should accept an upsert whose conflict WHERE skips a null value",
        options: withConnection(connections.withTag),
        code: normalizeIndent`
          function run(memberId: number, teamId: number | null) {
            return sql\`
              INSERT INTO member_team (member_id, team_id) VALUES (\${memberId}, 1)
              ON CONFLICT (id) DO UPDATE SET team_id = \${teamId} WHERE \${teamId}::int IS NOT NULL
            \`;
          }
        `,
      },
      {
        name: "should accept an INSERT ... SELECT whose WHERE skips a null value",
        options: withConnection(connections.withTag),
        code: normalizeIndent`
          function run(name: string | null) {
            return sql\`INSERT INTO team (name) SELECT \${name} WHERE \${name}::text IS NOT NULL\`;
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
            function run(name: string | null, id: number | null) {
              return sql\`UPDATE member SET first_name = \${name} WHERE id = \${id}\`;
            }
          `,
          error: buildError("first_name", "member"),
          line: 2,
          columns: [45, 52],
        }),
        name: "should report a value that can be null when another value chooses the rows",
      },
      {
        ...invalidQueryAt({
          code: normalizeIndent`
            function run(name: string | null, id: number) {
              return sql\`UPDATE member SET first_name = \${name} WHERE id = \${id} AND first_name IS DISTINCT FROM \${name}\`;
            }
          `,
          error: buildError("first_name", "member"),
          line: 2,
          columns: [45, 52],
        }),
        name: "should report an UPDATE that changes only the rows that differ",
      },
      {
        ...invalidQueryAt({
          code: normalizeIndent`
            function run(name: string | null) {
              return sql<{ id: number }>\`
                WITH added AS (INSERT INTO team (name) VALUES (\${name}) RETURNING id)
                SELECT id FROM added
              \`;
            }
          `,
          error: buildError("name", "team"),
          line: 3,
          columns: [52, 59],
        }),
        name: "should report a value that can be null in an INSERT inside WITH",
      },
      {
        ...invalidQueryAt({
          code: normalizeIndent`
            function run(memberId: number, teamId: number | null) {
              return sql\`
                INSERT INTO member_team (member_id, team_id) VALUES (\${memberId}, 1)
                ON CONFLICT (id) DO UPDATE SET team_id = \${teamId}
              \`;
            }
          `,
          error: buildError("team_id", "member_team"),
          line: 4,
          columns: [46, 55],
        }),
        name: "should report a value that can be null in an upsert's SET",
      },
      {
        ...invalidQueryAt({
          code: normalizeIndent`
            function run(name: string | null) {
              return sql\`INSERT INTO team (name) SELECT \${name}\`;
            }
          `,
          error: buildError("name", "team"),
          line: 2,
          columns: [45, 52],
        }),
        name: "should report a value that can be null in an INSERT ... SELECT",
      },
      {
        ...invalidQueryAt({
          code: normalizeIndent`
            function run(first: string, second: string | null) {
              return sql\`INSERT INTO team (name) VALUES (\${first}), (\${second})\`;
            }
          `,
          error: buildError("name", "team"),
          line: 2,
          columns: [58, 67],
        }),
        name: "should report a value that can be null in any row of a multi-row INSERT",
      },
      {
        ...invalidQueryAt({
          code: normalizeIndent`
            function run(name: string | null) {
              return sql\`INSERT INTO team (name) VALUES (\${name}) ON CONFLICT DO NOTHING\`;
            }
          `,
          error: buildError("name", "team"),
          line: 2,
          columns: [46, 53],
        }),
        name: "should report a value that can be null in an INSERT that skips conflicts",
      },
      {
        ...invalidQueryAt({
          code: normalizeIndent`
            function run(body: string | null) {
              return sql\`INSERT INTO note (body) VALUES (\${body})\`;
            }
          `,
          error: addHint("domain note_body does not allow null values"),
          line: 2,
          columns: [46, 53],
        }),
        name: "should report a value that can be null in a column of a NOT NULL domain",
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

  ruleTester.run("two queries with the same SQL whose WHERE tests different values", checkSqlRule, {
    valid: [
      {
        name: "should accept the query that tests the written value",
        options: withConnection(connections.withTag),
        code: normalizeIndent`
          function run(name: string | null, teamId: number) {
            return sql\`UPDATE team SET name = \${name} WHERE id = \${teamId} AND \${name}::text IS NOT NULL\`;
          }
        `,
      },
    ],
    invalid: [
      {
        ...invalidQueryAt({
          code: normalizeIndent`
            function run(name: string | null, teamId: number, other: string | null) {
              return sql\`UPDATE team SET name = \${name} WHERE id = \${teamId} AND \${other}::text IS NOT NULL\`;
            }
          `,
          error: buildError("name", "team"),
          line: 2,
          columns: [37, 44],
        }),
        name: "should report the query that tests another value",
      },
    ],
  });
});

function buildError(column: string, relation: string) {
  return addHint(
    `null value in column "${column}" of relation "${relation}" violates not-null constraint`,
  );
}

function addHint(message: string) {
  const hint = "PostgreSQL prepares this statement but refuses it when this value is null (23502).";
  return `${message}\nHint: ${hint}`;
}
