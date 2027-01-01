import { rules } from "@ts-safeql/eslint-plugin";
import { type TestDatabaseHandle, TestDatabaseProvisioner } from "@ts-safeql/test-utils";
import * as parser from "@typescript-eslint/parser";
import dedent from "dedent";
import { ESLint, type Linter } from "eslint";
import fs from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { type CheckResult, PlaygroundChecker } from "../src/checker/checker";
import { buildConnection } from "../src/checker/libraries";
import { examples } from "../src/examples";

const templateDir = path.resolve(import.meta.dirname, "node-project");
const queryFile = "query.ts";
const [{ schema }] = examples;
const jsonSchemaExample = examples.find(({ name }) => name === "JSON with a schema")!;

/** PostgreSQL 19 has no build of pg_jsonschema yet. */
const SERVER_WITH_JSON_SCHEMA = "postgres://postgres:postgres@localhost:55418/postgres";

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
  let databaseUrl: string;
  let projectDir: string;

  beforeAll(async () => {
    projectDir = await fs.mkdtemp(`${templateDir}-`);
    await fs.cp(templateDir, projectDir, { recursive: true });
    const provisioner = new TestDatabaseProvisioner();
    database = await provisioner.create();
    databaseUrl = provisioner.buildDatabaseUrl(database.name);
    await database.sql.unsafe(schema);
  });

  afterAll(async () => {
    await database.remove();
    await fs.rm(projectDir, { recursive: true });
  });

  it.each(Object.entries(cases))("should report the same for %s", async (_, code) => {
    // ACT
    const inPage = await checker.check({ schema, code });
    const inNode = await lintInNode(code, databaseUrl);

    // ASSERT
    expect(listMessages(inPage)).toEqual(inNode.map(toComparable));
  });

  it("should report the same as the real pg_jsonschema extension", async () => {
    // ARRANGE
    vi.stubEnv("SAFEQL_TEST_DATABASE_URL", SERVER_WITH_JSON_SCHEMA);
    onTestFinished(() => void vi.unstubAllEnvs());
    const provisioner = new TestDatabaseProvisioner();
    const jsonDatabase = await provisioner.create();
    onTestFinished(() => jsonDatabase.remove());
    await jsonDatabase.sql.unsafe(jsonSchemaExample.schema);

    const code = dedent`
      ${jsonSchemaExample.code}
      sql\`SELECT jsonb_matches_schema('{}', settings) AS matches FROM person\`;
      sql\`SELECT jsonschema_is_valid('{}') AS is_valid\`;
      sql\`SELECT jsonschema_validation_errors('{}', settings::json) AS errors FROM person\`;
    `;

    // ACT
    const inPage = await checker.check({ schema: jsonSchemaExample.schema, code });
    const inNode = await lintInNode(code, provisioner.buildDatabaseUrl(jsonDatabase.name));

    // ASSERT
    expect(listMessages(inPage)).toEqual(inNode.map(toComparable));
    expect(inNode).toHaveLength(6);
  });

  async function lintInNode(code: string, databaseUrl: string): Promise<Linter.LintMessage[]> {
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

    await fs.writeFile(path.join(projectDir, queryFile), code);
    const [{ messages }] = await eslint.lintFiles(queryFile);
    return messages;
  }
});

function listMessages(result: CheckResult) {
  return result.kind === "checked" ? result.messages.map(toComparable) : result;
}

function toComparable({ line, column, endLine, endColumn, message, fix }: Linter.LintMessage) {
  return { line, column, endLine, endColumn, message, fix };
}
