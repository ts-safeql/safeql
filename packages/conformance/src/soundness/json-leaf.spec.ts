import { describe, expect, it } from "vitest";
import { getLeafShape, STRING_TYPES } from "./json-leaf.ts";
import type { ReservedSessionHandle } from "../db.ts";
import { ColumnSampleReader } from "../seed/seed.ts";
import { NULL_VALUE } from "../seed/samples.ts";
import { SERVER_URL, runWithSetupDatabase } from "../test-database.ts";
import { loadParamTypes } from "./params.ts";

describe("getLeafShape", () => {
  it("should keep numbers and booleans in to_json and write other scalars as text", () => {
    // ARRANGE
    const types = ["int8", "bool", "timestamptz", "hstore", "some_extension_type"];

    // ACT
    const shapes = types.map(getLeafShape);

    // ASSERT
    expect(shapes).toEqual([
      { kind: "leaf", leaf: "number", from: null },
      { kind: "leaf", leaf: "boolean", from: null },
      { kind: "leaf", leaf: "string", from: null },
      { kind: "record", value: { kind: "any", from: null } },
      { kind: "any", from: null },
    ]);
  });
});

describe("STRING_TYPES", { skip: SERVER_URL === undefined }, () => {
  const setup = CORPUS_EXTENSIONS.map((name) => `create extension ${name};`).join("\n");

  it("should be the scalar types without a number, boolean, JSON or cast-to-JSON form", async () => {
    // ARRANGE
    const query = `
      select t.typname::text as name
        from pg_type t
       where t.typtype in ('b', 'r', 'm')
         and t.typsubscript <> 'array_subscript_handler'::regproc
         and t.typname not in ('bool', 'int2', 'int4', 'int8', 'float4', 'float8', 'numeric',
                               'json', 'jsonb')
         and not exists (select from pg_cast c
                          where c.castsource = t.oid
                            and c.casttarget in ('json'::regtype, 'jsonb'::regtype))
       order by 1`;

    // ACT
    const names = await runWithSetupDatabase({
      name: "json-leaf-test",
      setup,
      use: async ({ sql }) => (await sql.unsafe<{ name: string }[]>(query)).map((row) => row.name),
    });

    // ASSERT
    expect(names).toEqual([...STRING_TYPES].sort());
  });

  it("should serialize every seed sample to a JSON string", async () => {
    // ARRANGE
    const typeNames = STRING_TYPES;

    // ACT
    const kinds = await runWithSetupDatabase({
      name: "json-leaf-test",
      setup,
      use: (db) => {
        return db.runInRolledBackTransaction((session) => {
          return listJsonKinds(session, typeNames);
        });
      },
    });

    // ASSERT
    expect(kinds.size).toBeGreaterThan(40);
    expect([...new Set(kinds.values())]).toEqual(["string"]);
  });
});

const CORPUS_EXTENSIONS = ["citext", "hstore", "ltree", "cube", "seg", "isn"];

async function listJsonKinds(
  session: ReservedSessionHandle,
  typeNames: readonly string[],
): Promise<Map<string, string>> {
  const { connection } = session;

  const oids = await connection.unsafe<{ oid: number }[]>(
    "select oid::int from pg_type where typname = any ($1::text[])",
    [[...typeNames]],
  );

  const types = await loadParamTypes(
    connection,
    oids.map((row) => row.oid),
  );

  const kinds = new Map<string, string>();

  for (const { column } of types.values()) {
    const samples = await new ColumnSampleReader(session, "full").buildColumnSamples(column);

    for (const sample of samples.filter((value) => value !== NULL_VALUE)) {
      const [row] = await connection.unsafe<{ kind: string }[]>(
        `select json_typeof(to_json(${sample})) as kind`,
      );

      kinds.set(sample, row.kind);
    }
  }

  return kinds;
}
