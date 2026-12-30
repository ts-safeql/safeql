import { rules } from "@ts-safeql/eslint-plugin";
import { type TestDatabaseHandle, TestDatabaseProvisioner } from "@ts-safeql/test-utils";
import * as parser from "@typescript-eslint/parser";
import dedent from "dedent";
import { ESLint, type Linter } from "eslint";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type CheckResult, PlaygroundChecker } from "../src/checker/checker";
import { buildConnection } from "../src/checker/libraries";
import { examples } from "../src/examples";

const projectDir = path.resolve(import.meta.dirname, "node-project");
const [{ schema }] = examples;

const cases: Record<string, string> = {
  ...Object.fromEntries(
    examples
      .filter((example) => example.schema === schema)
      .map(({ name, code }) => [`the example ${name}`, code]),
  ),
  "an annotation that is a named type": dedent`
    type Person = { id: number; name: string; bio: string };
    interface Team { id: number; name: string }
    sql<Person>\`SELECT id, name, bio FROM person\`;
    sql<Team>\`SELECT id, name FROM team\`;
    sql<Pick<Person, "id">>\`SELECT id FROM person\`;
    sql<Record<string, number>>\`SELECT id FROM person\`;
  `,
  "a condition that is a part of the query": dedent`
    declare const isActive: boolean;
    declare const roles: ("owner" | "editor")[];
    const where = isActive ? sql\`WHERE joined_at IS NOT NULL\` : sql\`\`;
    sql<{ id: number }>\`SELECT id FROM person \${where}\`;
    sql<{ id: number }>\`SELECT id FROM person WHERE role = ANY(\${roles})\`;
    sql<{ id: number }>\`SELECT id FROM person WHERE \${isActive ? sql\`id = 1\` : sql\`nope = 2\`}\`;
  `,
  "values from built-in types": dedent`
    declare const at: Date;
    declare const ids: number[];
    declare const names: Map<string, number>;
    sql<{ id: number }>\`SELECT id FROM person WHERE joined_at > \${at}\`;
    sql<{ id: number }>\`SELECT id FROM person WHERE id = ANY(\${ids.map((id) => id + 1)})\`;
    sql<{ id: number }>\`SELECT id FROM person WHERE id = \${names.get("a") ?? 0}\`;
    sql<{ id: number }>\`SELECT id FROM person WHERE name = \${ids.length}\`;
  `,
  "aggregates, arrays and set operations": dedent`
    sql\`SELECT count(*), max(joined_at), array_agg(name) AS names FROM person\`;
    sql\`SELECT id, name FROM person UNION SELECT id, NULL FROM team\`;
    sql\`WITH owners AS (SELECT * FROM person WHERE role = 'owner') SELECT id, bio FROM owners\`;
    sql\`SELECT CASE WHEN id > 1 THEN 'big' ELSE 'small' END AS size, coalesce(bio, '') AS bio FROM person\`;
    sql\`SELECT count(*) OVER (PARTITION BY team_id) AS peers, 1.5::numeric AS rate FROM person\`;
  `,
  "changes to rows": dedent`
    sql\`INSERT INTO team (name) VALUES (\${"a"}) RETURNING id\`;
    sql\`UPDATE person SET bio = NULL WHERE id = 1 RETURNING *\`;
    sql\`DELETE FROM person WHERE id = 1\`;
    sql<{ id: number }>\`DELETE FROM person WHERE id = 1\`;
    sql\`INSERT INTO person (bio) VALUES ('x')\`;
  `,
  "SQL with syntax errors": dedent`
    sql\`SELEC id FROM person\`;
    sql\`SELECT id FROM\`;
    sql\`
      SELECT id
      FROM person
      WHERE name = 'x
    \`;
  `,
  "a library": dedent`
    import { Kysely, sql } from "kysely";
    declare const db: Kysely<{ person: { id: number; name: string } }>;
    sql<{ id: string }>\`SELECT id FROM person\`.execute(db);
    db.selectFrom("person").select(sql<string>\`upper(nmae)\`.as("shout")).execute();
  `,
  "TypeScript with a syntax error": "sql<{ id: number>`SELECT id FROM person`;",
};

describe("the playground and the plugin in Node.js", () => {
  const checker = new PlaygroundChecker();
  let database: TestDatabaseHandle;

  beforeAll(async () => {
    database = await new TestDatabaseProvisioner().create();
    await database.sql.unsafe(schema);
  });

  afterAll(async () => {
    await database.remove();
  });

  it.each(Object.entries(cases))("should report the same for %s", async (_, code) => {
    // ACT
    const inPage = await checker.check({ schema, code });
    const inNode = await lintInNode(code);

    // ASSERT
    expect(listMessages(inPage)).toEqual(inNode.map(toComparable));
  });

  async function lintInNode(code: string): Promise<Linter.LintMessage[]> {
    const databaseUrl = new TestDatabaseProvisioner().buildDatabaseUrl(database.name);
    const connections = buildConnection(code, databaseUrl);

    const config = {
      files: ["**/*.ts"],
      languageOptions: { parser, parserOptions: { projectService: true } },
      plugins: { "@ts-safeql": { rules } },
      rules: { "@ts-safeql/check-sql": ["error", { connections }] },
    } as unknown as Linter.Config;

    const eslint = new ESLint({
      cwd: projectDir,
      overrideConfigFile: true,
      overrideConfig: config,
    });

    const [{ messages }] = await eslint.lintText(code, { filePath: "query.ts" });
    return messages;
  }
});

function listMessages(result: CheckResult) {
  return result.kind === "checked" ? result.messages.map(toComparable) : result;
}

function toComparable({ line, column, endLine, endColumn, message, fix }: Linter.LintMessage) {
  return { line, column, endLine, endColumn, message, fix };
}
