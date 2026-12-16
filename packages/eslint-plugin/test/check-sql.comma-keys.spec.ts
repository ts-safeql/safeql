import {
  checkSqlRule,
  ruleTester,
  setupCheckSqlRuleTester,
} from "../src/rules/check-sql/check-sql.test-utils";
import { describe } from "vitest";

const { connections, withConnection } = setupCheckSqlRuleTester();

const target = {
  wrapper: "conn.query",
  transform: "{type}[]" as const,
};

describe("check-sql", () => {
  ruleTester.run("comma-containing column names through a {type}[] transform", checkSqlRule, {
    valid: [
      {
        name: "matview columns whose names contain ', ' compare as equal",
        options: withConnection(connections.base, { targets: [target] }),
        code: `const result = conn.query<{ member_id: number | null; "admins, active %": number; "viewers, inactive %": number }[]>(sql\`SELECT * FROM member_role_ratio\`);`,
      },
    ],
    invalid: [
      {
        name: "a genuine type mismatch on a comma-named column is still reported",
        options: withConnection(connections.base, { targets: [target] }),
        code: `const result = conn.query<{ member_id: number | null; "admins, active %": string; "viewers, inactive %": number }[]>(sql\`SELECT * FROM member_role_ratio\`);`,
        output: `const result = conn.query<{ member_id: number | null; 'admins, active %': number; 'viewers, inactive %': number }[]>(sql\`SELECT * FROM member_role_ratio\`);`,
        errors: [{ messageId: "incorrectTypeAnnotations" }],
      },
    ],
  });
});
