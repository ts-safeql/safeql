import { rules } from "@ts-safeql/eslint-plugin";
import { TestDatabaseProvisioner, type TestDatabaseHandle } from "@ts-safeql/test-utils";
import parser from "@typescript-eslint/parser";
import { TSESLint } from "@typescript-eslint/utils";
import path from "path";
import { DataSource } from "typeorm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const FIXTURE_FOLDER = path.resolve(__dirname, "./ts-fixture");

const SAMPLES: Record<string, string> = {
  bit: "B'1'",
  bool: "true",
  bpchar: "chr(97)",
  bytea: "'\\x01'",
  cidr: "'10.0.0.0/8'",
  circle: "'<(1,2),3>'",
  citext: "chr(97)",
  date: "'2026-01-01'",
  float4: "1.5",
  float8: "1.5",
  inet: "'127.0.0.1'",
  int2: "1",
  int4: "1",
  int8: "1",
  interval: "'1 day'",
  json: "'{}'",
  jsonb: "'{}'",
  macaddr: "'08:00:2b:01:02:03'",
  money: "1.5::numeric",
  name: "'a'",
  numeric: "1.5",
  numrange: "'[1,2)'",
  oid: "1",
  point: "'(1,2)'",
  text: "chr(97)",
  time: "'10:00'",
  timestamp: "'2026-01-01'",
  timestamptz: "'2026-01-01'",
  timetz: "'10:00+00'",
  tstzrange: "'[2026-01-01,)'",
  uuid: "gen_random_uuid()",
  varbit: "B'101'",
  varchar: "chr(97)",
  xml: "'<a/>'",
};

const ARRAY_TYPES = `
  SELECT array_type.typname AS name, format_type(array_type.oid, NULL) AS type
  FROM pg_type AS element
  JOIN pg_type AS array_type ON array_type.oid = element.typarray
  WHERE element.typtype IN ('b', 'r', 'm')
  ORDER BY 1
`;

describe("the types of the columns TypeORM returns", () => {
  let database: TestDatabaseHandle;
  let dataSource: DataSource;

  beforeAll(async () => {
    database = await new TestDatabaseProvisioner().create();
    await database.sql`CREATE EXTENSION citext`;
    await database.sql`CREATE EXTENSION hstore`;
    await database.sql`CREATE EXTENSION ltree`;
    dataSource = await new DataSource({ type: "postgres", url: database.url }).initialize();
  });

  afterAll(async () => {
    await dataSource.destroy();
    await database.remove();
  });

  it("should fit the value of each type, and of an array of it", async () => {
    // ARRANGE
    const queries = Object.entries(SAMPLES).flatMap(([type, sample]) => {
      return [`SELECT ${sample}::${type} AS value`, `SELECT ARRAY[${sample}::${type}] AS value`];
    });

    // ACT
    const mistakes = await listMistakes(queries);

    // ASSERT
    expect(mistakes).toEqual([]);
  });

  it("should be an array for each array type node-postgres parses, else a string", async () => {
    // ARRANGE
    const types = await dataSource.query<{ type: string }[]>(ARRAY_TYPES);
    const queries = types.map(({ type }) => `SELECT '{}'::${type} AS value`);

    // ACT
    const mistakes = await listMistakes(queries);

    // ASSERT
    expect(queries.length).toBeGreaterThan(70);
    expect(mistakes).toEqual([]);
  });

  async function listMistakes(queries: readonly string[]): Promise<string[]> {
    const types = listExpectedTypes(queries);
    const mistakes: string[] = [];

    for (const [index, query] of queries.entries()) {
      const [{ value }] = await dataSource.query<{ value: unknown }[]>(query);

      if (!isFitting(types[index], value)) {
        mistakes.push(`${query} is typed ${types[index]}, and returns ${JSON.stringify(value)}`);
      }
    }

    return mistakes;
  }

  function listExpectedTypes(queries: readonly string[]): string[] {
    const calls = queries.map((query) => `dataSource.query(${JSON.stringify(query)});`);
    const source = `import type { DataSource } from "typeorm";\ndeclare const dataSource: DataSource;\n${calls.join("\n")}`;

    const connections = {
      databaseUrl: database.url,
      plugins: [{ package: path.resolve(__dirname, "../src/index.ts"), config: {} }],
    };

    const config: TSESLint.FlatConfig.Config = {
      files: ["**/*.ts"],
      plugins: { "@ts-safeql": { rules } },
      languageOptions: {
        parser,
        parserOptions: { projectService: true, tsconfigRootDir: FIXTURE_FOLDER },
      },
      rules: { "@ts-safeql/check-sql": ["error", { connections }] },
    };

    return new TSESLint.Linter({ cwd: FIXTURE_FOLDER })
      .verify(source, config, path.join(FIXTURE_FOLDER, "file.ts"))
      .map(({ fix, message }) => {
        const annotation = /^<\{ value: (?<type>.*) \}\[\]>$/.exec(fix?.text ?? "");
        return annotation?.groups?.type ?? message;
      });
  }
});

function isFitting(type: string, value: unknown): boolean {
  if (type.endsWith("[]")) {
    return Array.isArray(value) && value.every((element) => isFitting(type.slice(0, -2), element));
  }

  switch (type) {
    case "any":
      return true;
    case "Date":
      return value instanceof Date;
    case "string":
    case "number":
    case "boolean":
      return typeof value === type;
    default:
      return type.startsWith("{") && !Array.isArray(value) && areFieldsFitting(type, value);
  }
}

function areFieldsFitting(type: string, value: unknown): boolean {
  return Object.entries(value ?? {}).every(([name, field]) => {
    return new RegExp(`\\b${name}\\??: ${typeof field}\\b`).test(type);
  });
}
