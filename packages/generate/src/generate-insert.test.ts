import { normalizeIndent } from "@ts-safeql/shared";
import { generateTestDatabaseName, setupTestDatabase } from "@ts-safeql/test-utils";
import { Sql } from "postgres";
import { afterAll, beforeAll, describe, test } from "vitest";
import { createTestQuery } from "./test-utils";

type SQL = Sql<Record<string, unknown>>;

let sql!: SQL;
let dropFn!: () => Promise<number>;

let testQuery: ReturnType<typeof createTestQuery>;

beforeAll(async () => {
  const testDatabase = await setupTestDatabase({
    databaseName: generateTestDatabaseName(),
    postgresUrl: "postgres://postgres:postgres@localhost:5432/postgres",
  });

  dropFn = testDatabase.drop;
  sql = testDatabase.sql;

  testQuery = createTestQuery(sql);
});

afterAll(async () => {
  await sql.end();
  await dropFn();
});

describe("INSERT validation", () => {
  test("insert forgetting non-nullable column should error", async () => {
    await testQuery({
      schema: `CREATE TABLE test_tbl (id SERIAL PRIMARY KEY, required TEXT NOT NULL);`,
      query: `INSERT INTO test_tbl (id) VALUES (1)`,
      expectedError: normalizeIndent`
        null value in column "required" violates not-null constraint
        Hint: Column "required" is not nullable and has no default value.
      `,
    });
  });

  test("insert with a before insert trigger can fill a non-nullable column", async () => {
    await testQuery({
      schema: `
        CREATE TABLE test_tbl (id SERIAL PRIMARY KEY, required TEXT NOT NULL);
        CREATE FUNCTION fill_required() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          NEW.required := 'filled';
          RETURN NEW;
        END;
        $$;
        CREATE TRIGGER fill_required
          BEFORE INSERT ON test_tbl
          FOR EACH ROW EXECUTE FUNCTION fill_required();
      `,
      query: `INSERT INTO test_tbl (id) VALUES (1)`,
      expected: null,
      unknownColumns: [],
    });
  });

  test("after insert trigger does not bypass non-null validation", async () => {
    await testQuery({
      schema: `
        CREATE TABLE test_tbl (id SERIAL PRIMARY KEY, required TEXT NOT NULL);
        CREATE FUNCTION fill_required() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          NEW.required := 'filled';
          RETURN NEW;
        END;
        $$;
        CREATE TRIGGER fill_required
          AFTER INSERT ON test_tbl
          FOR EACH ROW EXECUTE FUNCTION fill_required();
      `,
      query: `INSERT INTO test_tbl (id) VALUES (1)`,
      expectedError: normalizeIndent`
        null value in column "required" violates not-null constraint
        Hint: Column "required" is not nullable and has no default value.
      `,
    });
  });

  test("disabled before insert trigger does not bypass non-null validation", async () => {
    await testQuery({
      schema: `
        CREATE TABLE test_tbl (id SERIAL PRIMARY KEY, required TEXT NOT NULL);
        CREATE FUNCTION fill_required() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          NEW.required := 'filled';
          RETURN NEW;
        END;
        $$;
        CREATE TRIGGER fill_required
          BEFORE INSERT ON test_tbl
          FOR EACH ROW EXECUTE FUNCTION fill_required();
        ALTER TABLE test_tbl DISABLE TRIGGER fill_required;
      `,
      query: `INSERT INTO test_tbl (id) VALUES (1)`,
      expectedError: normalizeIndent`
        null value in column "required" violates not-null constraint
        Hint: Column "required" is not nullable and has no default value.
      `,
    });
  });

  test("before insert trigger on a partition can fill a non-nullable column when inserting into the parent", async () => {
    await testQuery({
      schema: `
        CREATE TABLE test_tbl (id INT, required TEXT NOT NULL) PARTITION BY RANGE (id);
        CREATE TABLE test_tbl_partition PARTITION OF test_tbl FOR VALUES FROM (0) TO (100);
        CREATE FUNCTION fill_required() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          NEW.required := 'filled';
          RETURN NEW;
        END;
        $$;
        CREATE TRIGGER fill_required
          BEFORE INSERT ON test_tbl_partition
          FOR EACH ROW EXECUTE FUNCTION fill_required();
      `,
      query: `INSERT INTO test_tbl (id) VALUES (1)`,
      expected: null,
      unknownColumns: [],
    });
  });

  test("before insert trigger on an inherited child does not satisfy a parent insert", async () => {
    await testQuery({
      schema: `
        CREATE TABLE parent_tbl (id INT, required TEXT NOT NULL);
        CREATE TABLE child_tbl () INHERITS (parent_tbl);
        CREATE FUNCTION fill_required() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          NEW.required := 'filled';
          RETURN NEW;
        END;
        $$;
        CREATE TRIGGER fill_required
          BEFORE INSERT ON child_tbl
          FOR EACH ROW EXECUTE FUNCTION fill_required();
      `,
      query: `INSERT INTO parent_tbl (id) VALUES (1)`,
      expectedError: normalizeIndent`
        null value in column "required" violates not-null constraint
        Hint: Column "required" is not nullable and has no default value.
      `,
    });
  });

  test("insert with non-nullable default column is fine", async () => {
    await testQuery({
      schema: `CREATE TABLE test_tbl (id SERIAL PRIMARY KEY, required TEXT NOT NULL, defaulted TEXT NOT NULL DEFAULT 'def');`,
      query: `INSERT INTO test_tbl (required) VALUES ('val') RETURNING *`,
      expected: [
        ["id", { kind: "type", value: "number", type: "int4" }],
        ["required", { kind: "type", value: "string", type: "text" }],
        ["defaulted", { kind: "type", value: "string", type: "text" }],
      ],
      unknownColumns: ["id", "required", "defaulted"],
    });
  });

  test("insert with different case should still error", async () => {
    await testQuery({
      schema: `CREATE TABLE test_tbl (id SERIAL PRIMARY KEY, required TEXT NOT NULL);`,
      query: `INSERT INTO test_tbl (id) VALUES (1)`,
      expectedError: normalizeIndent`
        null value in column "required" violates not-null constraint
        Hint: Column "required" is not nullable and has no default value.
      `,
    });
  });

  test("INSERT DEFAULT VALUES with all columns having defaults or identity", async () => {
    await testQuery({
      schema: `
        CREATE TABLE test_tbl (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL DEFAULT 'default',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `,
      query: `INSERT INTO test_tbl DEFAULT VALUES RETURNING *`,
      expected: [
        ["id", { kind: "type", value: "number", type: "int4" }],
        ["name", { kind: "type", value: "string", type: "text" }],
        ["created_at", { kind: "type", value: "Date", type: "timestamptz" }],
      ],
      unknownColumns: ["id", "name", "created_at"],
    });
  });

  test("INSERT DEFAULT VALUES with missing non-nullable column should error", async () => {
    await testQuery({
      schema: `
        CREATE TABLE test_tbl (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );
      `,
      query: `INSERT INTO test_tbl DEFAULT VALUES`,
      expectedError: normalizeIndent`
        null value in column "name" violates not-null constraint
        Hint: Column "name" is not nullable and has no default value.
      `,
    });
  });

  test("INSERT with SELECT should validate target columns", async () => {
    await testQuery({
      schema: `
        CREATE TABLE source_tbl (id INT, name TEXT);
        CREATE TABLE target_tbl (id SERIAL PRIMARY KEY, name TEXT NOT NULL, required TEXT NOT NULL);
      `,
      query: `INSERT INTO target_tbl (id, name) SELECT id, name FROM source_tbl`,
      expectedError: normalizeIndent`
        null value in column "required" violates not-null constraint
        Hint: Column "required" is not nullable and has no default value.
      `,
    });
  });

  test("INSERT with SELECT providing all required columns should succeed", async () => {
    await testQuery({
      schema: `
        CREATE TABLE source_tbl (id INT, name TEXT, required TEXT);
        CREATE TABLE target_tbl (id SERIAL PRIMARY KEY, name TEXT NOT NULL, required TEXT NOT NULL);
      `,
      query: `INSERT INTO target_tbl (name, required) SELECT name, required FROM source_tbl RETURNING *`,
      expected: [
        ["id", { kind: "type", value: "number", type: "int4" }],
        ["name", { kind: "type", value: "string", type: "text" }],
        ["required", { kind: "type", value: "string", type: "text" }],
      ],
      unknownColumns: ["id", "name", "required"],
    });
  });

  test("INSERT with OVERRIDING SYSTEM VALUE should still validate other columns", async () => {
    await testQuery({
      schema: `
        CREATE TABLE test_tbl (
          id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
          name TEXT NOT NULL
        );
      `,
      query: `INSERT INTO test_tbl (id) OVERRIDING SYSTEM VALUE VALUES (1)`,
      expectedError: normalizeIndent`
        null value in column "name" violates not-null constraint
        Hint: Column "name" is not nullable and has no default value.
      `,
    });
  });

  test("INSERT with OVERRIDING USER VALUE should still validate other columns", async () => {
    await testQuery({
      schema: `
        CREATE TABLE test_tbl (
          id INTEGER PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY,
          name TEXT NOT NULL
        );
      `,
      query: `INSERT INTO test_tbl (id, name) OVERRIDING USER VALUE VALUES (1, 'test') RETURNING *`,
      expected: [
        ["id", { kind: "type", value: "number", type: "int4" }],
        ["name", { kind: "type", value: "string", type: "text" }],
      ],
      unknownColumns: ["id", "name"],
    });
  });

  test("INSERT with ON CONFLICT should still validate INSERT part", async () => {
    await testQuery({
      schema: `
        CREATE TABLE test_tbl (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          unique_col TEXT UNIQUE
        );
      `,
      query: `INSERT INTO test_tbl (id) VALUES (1) ON CONFLICT (unique_col) DO NOTHING`,
      expectedError: normalizeIndent`
        null value in column "name" violates not-null constraint
        Hint: Column "name" is not nullable and has no default value.
      `,
    });
  });

  test("INSERT with generated columns should not require them", async () => {
    await testQuery({
      schema: `
        CREATE TABLE test_tbl (
          id INT NOT NULL,
          doubled INT GENERATED ALWAYS AS (id * 2) STORED,
          name TEXT NOT NULL
        );
      `,
      query: `INSERT INTO test_tbl (id, name) VALUES (1, 'test') RETURNING *`,
      expected: [
        ["id", { kind: "type", value: "number", type: "int4" }],
        [
          "doubled",
          {
            kind: "union",
            value: [
              { kind: "type", value: "number", type: "int4" },
              { kind: "type", value: "null", type: "null" },
            ],
          },
        ],
        ["name", { kind: "type", value: "string", type: "text" }],
      ],
      unknownColumns: ["id", "doubled", "name"],
    });
  });

  test("multi-row INSERT should validate columns once", async () => {
    await testQuery({
      schema: `
        CREATE TABLE test_tbl (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL
        );
      `,
      query: `INSERT INTO test_tbl (id) VALUES (1), (2), (3)`,
      expectedError: normalizeIndent`
        null value in column "name" violates not-null constraint
        Hint: Column "name" is not nullable and has no default value.
      `,
    });
  });

  test("INSERT with CTE should validate target columns", async () => {
    await testQuery({
      schema: `
        CREATE TABLE test_tbl (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          required TEXT NOT NULL
        );
      `,
      query: `
        WITH data AS (SELECT 1 as id, 'test' as name)
        INSERT INTO test_tbl (id, name) SELECT * FROM data
      `,
      expectedError: normalizeIndent`
        null value in column "required" violates not-null constraint
        Hint: Column "required" is not nullable and has no default value.
      `,
    });
  });

  test("INSERT into inherited table should validate all required columns", async () => {
    await testQuery({
      schema: `
        CREATE TABLE parent_tbl (
          id SERIAL PRIMARY KEY,
          parent_name TEXT NOT NULL
        );
        CREATE TABLE child_tbl (
          child_name TEXT NOT NULL
        ) INHERITS (parent_tbl);
      `,
      query: `INSERT INTO child_tbl (parent_name) VALUES ('test')`,
      expectedError: normalizeIndent`
        null value in column "child_name" violates not-null constraint
        Hint: Column "child_name" is not nullable and has no default value.
      `,
    });
  });

  test("positional INSERT without explicit column list should succeed when all required columns provided", async () => {
    await testQuery({
      schema: `
        CREATE TABLE test_tbl (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          optional TEXT
        );
      `,
      query: `INSERT INTO test_tbl VALUES (DEFAULT, 'test', NULL) RETURNING *`,
      expected: [
        ["id", { kind: "type", value: "number", type: "int4" }],
        ["name", { kind: "type", value: "string", type: "text" }],
        [
          "optional",
          {
            kind: "union",
            value: [
              { kind: "type", value: "string", type: "text" },
              { kind: "type", value: "null", type: "null" },
            ],
          },
        ],
      ],
      unknownColumns: ["id", "name", "optional"],
    });
  });

  test("positional INSERT without explicit column list should error when missing required columns", async () => {
    await testQuery({
      schema: `
        CREATE TABLE test_tbl (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          required TEXT NOT NULL
        );
      `,
      query: `INSERT INTO test_tbl VALUES (1, 'test')`,
      expectedError: normalizeIndent`
        null value in column "required" violates not-null constraint
        Hint: Column "required" is not nullable and has no default value.
      `,
    });
  });

  test("INSERT with explicit column list should validate correctly", async () => {
    await testQuery({
      schema: `
        CREATE TABLE test_tbl (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          email TEXT NOT NULL,
          optional TEXT
        );
      `,
      query: `INSERT INTO test_tbl (name, email) VALUES ('test', 'test@example.com') RETURNING *`,
      expected: [
        ["id", { kind: "type", value: "number", type: "int4" }],
        ["name", { kind: "type", value: "string", type: "text" }],
        ["email", { kind: "type", value: "string", type: "text" }],
        [
          "optional",
          {
            kind: "union",
            value: [
              { kind: "type", value: "string", type: "text" },
              { kind: "type", value: "null", type: "null" },
            ],
          },
        ],
      ],
      unknownColumns: ["id", "name", "email", "optional"],
    });
  });

  test("INSERT with DEFAULT value should succeed when column has default", async () => {
    await testQuery({
      schema: `
        CREATE TABLE test_tbl (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL DEFAULT 'default'
        );
      `,
      query: `INSERT INTO test_tbl (id) VALUES (DEFAULT) RETURNING *`,
      expected: [
        ["id", { kind: "type", value: "number", type: "int4" }],
        ["name", { kind: "type", value: "string", type: "text" }],
      ],
      unknownColumns: ["id", "name"],
    });
  });

  test("INSERT with positional VALUES should match table column order", async () => {
    await testQuery({
      schema: `
        CREATE TABLE test_tbl (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          email TEXT,
          optional TEXT
        );
      `,
      query: `INSERT INTO test_tbl VALUES (DEFAULT, 'test', 'test@example.com', NULL) RETURNING *`,
      expected: [
        ["id", { kind: "type", value: "number", type: "int4" }],
        ["name", { kind: "type", value: "string", type: "text" }],
        [
          "email",
          {
            kind: "union",
            value: [
              { kind: "type", value: "string", type: "text" },
              { kind: "type", value: "null", type: "null" },
            ],
          },
        ],
        [
          "optional",
          {
            kind: "union",
            value: [
              { kind: "type", value: "string", type: "text" },
              { kind: "type", value: "null", type: "null" },
            ],
          },
        ],
      ],
      unknownColumns: ["id", "name", "email", "optional"],
    });
  });

  test("INSERT with SELECT without column list should validate all table columns", async () => {
    await testQuery({
      schema: `
        CREATE TABLE source_tbl (id INT, name TEXT, email TEXT);
        CREATE TABLE test_tbl (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          email TEXT,
          optional TEXT
        );
      `,
      query: `
        INSERT INTO test_tbl 
        SELECT id, name, email FROM source_tbl
        RETURNING *
      `,
      expected: [
        ["id", { kind: "type", value: "number", type: "int4" }],
        ["name", { kind: "type", value: "string", type: "text" }],
        [
          "email",
          {
            kind: "union",
            value: [
              { kind: "type", value: "string", type: "text" },
              { kind: "type", value: "null", type: "null" },
            ],
          },
        ],
        [
          "optional",
          {
            kind: "union",
            value: [
              { kind: "type", value: "string", type: "text" },
              { kind: "type", value: "null", type: "null" },
            ],
          },
        ],
      ],
      unknownColumns: ["id", "name", "email", "optional"],
    });
  });

  test("INSERT DEFAULT VALUES should succeed with all defaults", async () => {
    await testQuery({
      schema: `
        CREATE TABLE test_tbl (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL DEFAULT 'default'
        );
      `,
      query: `INSERT INTO test_tbl DEFAULT VALUES RETURNING *`,
      expected: [
        ["id", { kind: "type", value: "number", type: "int4" }],
        ["name", { kind: "type", value: "string", type: "text" }],
      ],
      unknownColumns: ["id", "name"],
    });
  });

  test("INSERT with fewer positional values than columns should error on missing required columns", async () => {
    await testQuery({
      schema: `
        CREATE TABLE test_tbl (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          email TEXT NOT NULL,
          optional TEXT
        );
      `,
      query: `INSERT INTO test_tbl VALUES (DEFAULT, 'test')`,
      expectedError: normalizeIndent`
        null value in column "email" violates not-null constraint
        Hint: Column "email" is not nullable and has no default value.
      `,
    });
  });

  test("INSERT with type override in conjunction with unrelated column override should use custom type", async () => {
    await testQuery({
      options: {
        overrides: {
          types: { timestamptz: "Instant" },
          columns: { "tbl2.col": "CustomType" },
        },
      },
      schema: `
        CREATE TABLE IF NOT EXISTS tbl (
          col TIMESTAMPTZ NOT NULL
        );
      `,
      query: `
        INSERT INTO tbl (col) VALUES (NOW()) RETURNING *
      `,
      expected: [["col", { kind: "type", value: "Instant", type: "timestamptz" }]],
      unknownColumns: ["col"],
    });
  });

  test("INSERT with column override and aliased returning should use custom type", async () => {
    await testQuery({
      options: {
        overrides: {
          columns: { "test_tbl.col": "CustomType" },
        },
      },
      schema: `CREATE TABLE test_tbl (col TEXT NOT NULL);`,
      query: `INSERT INTO test_tbl (col) VALUES ('val') RETURNING col AS aliased_col`,
      expected: [["aliased_col", { kind: "type", value: "CustomType", type: "text" }]],
      unknownColumns: ["aliased_col"],
    });
  });
});
