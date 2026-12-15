import { test } from "vitest";
import { setupGenerateTest } from "./generate.test-setup";

const testQuery = setupGenerateTest();

test("falls back to the described type when the operator infers an array", async () => {
  await testQuery({
    query: `SELECT 'x:' || gen_random_uuid() AS key`,
    expected: [
      [
        "key",
        {
          kind: "union",
          value: [
            { kind: "type", value: "string", type: "text" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});

test("falls back to the described type when the function infers unknown", async () => {
  await testQuery({
    query: `SELECT to_char(now(), 'YYYY') AS y`,
    expected: [
      [
        "y",
        {
          kind: "union",
          value: [
            { kind: "type", value: "string", type: "text" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});

test("falls back to the described type for functions outside pg_catalog", async () => {
  await testQuery({
    schema: `
      CREATE FUNCTION dbg_identity(uuid) RETURNS uuid
      LANGUAGE sql AS $$ SELECT $1 $$;
    `,
    query: `SELECT dbg_identity(gen_random_uuid()) AS id`,
    expected: [
      [
        "id",
        {
          kind: "union",
          value: [
            { kind: "type", value: "string", type: "uuid" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});

test("preserves unknown custom function return types in JSON object fields", async () => {
  await testQuery({
    schema: `
      CREATE TYPE dbg_json_pair AS (id int, label text);
      CREATE FUNCTION dbg_json_pair_fn() RETURNS dbg_json_pair
      LANGUAGE sql AS $$ SELECT ROW(1, 'pair')::dbg_json_pair $$;
    `,
    query: `SELECT json_build_object('n', 1, 'id', dbg_json_pair_fn()) AS payload`,
    expected: [
      [
        "payload",
        {
          kind: "object",
          value: [
            [
              "n",
              {
                kind: "literal",
                value: "1",
                base: { kind: "type", value: "number", type: "int4" },
              },
            ],
            [
              "id",
              {
                kind: "union",
                value: [
                  { kind: "type", value: "unknown", type: "dbg_json_pair" },
                  { kind: "type", value: "null", type: "null" },
                ],
              },
            ],
          ],
        },
      ],
    ],
  });
});

test("preserves array dimensions and null elements for custom function returns", async () => {
  await testQuery({
    schema: `
      CREATE FUNCTION dbg_identity(uuid) RETURNS uuid
      LANGUAGE sql AS $$ SELECT $1 $$;
    `,
    query: `SELECT ARRAY[ARRAY[dbg_identity(gen_random_uuid()), NULL::uuid]] AS ids`,
    expected: [
      [
        "ids",
        {
          kind: "array",
          value: {
            kind: "array",
            value: {
              kind: "union",
              value: [
                { kind: "type", value: "string", type: "uuid" },
                { kind: "type", value: "null", type: "null" },
              ],
            },
          },
        },
      ],
    ],
  });
});

test("applies type overrides to custom function return types in arrays", async () => {
  await testQuery({
    schema: `
      CREATE FUNCTION dbg_identity(uuid) RETURNS uuid
      LANGUAGE sql AS $$ SELECT $1 $$;
    `,
    overrides: { types: { uuid: "UUID" } },
    query: `SELECT ARRAY[dbg_identity(gen_random_uuid())] AS ids`,
    expected: [
      [
        "ids",
        {
          kind: "array",
          value: {
            kind: "union",
            value: [
              { kind: "type", value: "UUID", type: "uuid" },
              { kind: "type", value: "null", type: "null" },
            ],
          },
        },
      ],
    ],
  });
});

test("preserves the nested array shape of visible custom function returns", async () => {
  await testQuery({
    schema: `
      CREATE FUNCTION dbg_array() RETURNS int[]
      LANGUAGE sql AS $$ SELECT ARRAY[2] $$;
    `,
    query: `SELECT ARRAY[dbg_array()] AS vals`,
    expected: [
      [
        "vals",
        {
          kind: "array",
          value: {
            kind: "union",
            value: [
              {
                kind: "array",
                value: {
                  kind: "union",
                  value: [
                    { kind: "type", value: "unknown", type: "unknown" },
                    { kind: "type", value: "null", type: "null" },
                  ],
                },
              },
              { kind: "type", value: "null", type: "null" },
            ],
          },
        },
      ],
    ],
  });
});

test("keeps a domain override for a domain over an array", async () => {
  await testQuery({
    schema: `
      CREATE DOMAIN dbg_scores AS integer[];
      CREATE TABLE dbg_domain_scores (scores dbg_scores NOT NULL);
    `,
    overrides: { types: { dbg_scores: "Scores" } },
    query: `SELECT scores FROM dbg_domain_scores`,
    expected: [["scores", { kind: "type", value: "Scores", type: "dbg_scores" }]],
  });
});

test("keeps builtin JSON inference when a visible overload rejects the call arity", async () => {
  await testQuery({
    schema: `
      CREATE FUNCTION public.json_build_object(uuid) RETURNS integer[]
      LANGUAGE sql AS $$ SELECT ARRAY[1] $$;
    `,
    query: `SELECT json_build_object('id', 1) AS payload`,
    expected: [
      [
        "payload",
        {
          kind: "object",
          value: [
            [
              "id",
              {
                kind: "literal",
                value: "1",
                base: { kind: "type", value: "number", type: "int4" },
              },
            ],
          ],
        },
      ],
    ],
  });
});

test("uses PostgreSQL's overload for an uncast floating-point literal", async () => {
  await testQuery({
    schema: `
      CREATE FUNCTION dbg_pick(numeric) RETURNS text
      LANGUAGE sql AS $$ SELECT 'numeric'::text $$;
      CREATE FUNCTION dbg_pick(double precision) RETURNS boolean
      LANGUAGE sql AS $$ SELECT true $$;
    `,
    query: `SELECT dbg_pick(1.5) AS value`,
    expected: [
      [
        "value",
        {
          kind: "union",
          value: [
            { kind: "type", value: "string", type: "text" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});

test("keeps explicit casts exact when resolving overloads", async () => {
  await testQuery({
    schema: `
      CREATE FUNCTION dbg_pick(numeric) RETURNS text
      LANGUAGE sql AS $$ SELECT 'numeric'::text $$;
      CREATE FUNCTION dbg_pick(double precision) RETURNS boolean
      LANGUAGE sql AS $$ SELECT true $$;
    `,
    query: `SELECT dbg_pick(1.5::double precision) AS value`,
    expected: [
      [
        "value",
        {
          kind: "union",
          value: [
            { kind: "type", value: "boolean", type: "bool" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});

test("rejects polymorphic overloads with conflicting shared bindings", async () => {
  await testQuery({
    schema: `
      CREATE FUNCTION dbg_poly(anyelement, anyelement) RETURNS boolean
      LANGUAGE sql AS $$ SELECT true $$;
      CREATE FUNCTION dbg_poly(bigint, text) RETURNS text
      LANGUAGE sql AS $$ SELECT 'concrete'::text $$;
    `,
    query: `SELECT dbg_poly(1, 'x'::text) AS value`,
    expected: [
      [
        "value",
        {
          kind: "union",
          value: [
            { kind: "type", value: "string", type: "text" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});

test("does not prefer a defaulted overload over an exact-arity overload", async () => {
  await testQuery({
    schema: `
      CREATE SCHEMA dbg_a;
      CREATE SCHEMA dbg_b;
      CREATE FUNCTION dbg_a.dbg_pick(integer) RETURNS boolean
      LANGUAGE sql AS $$ SELECT true $$;
      CREATE FUNCTION dbg_b.dbg_pick(integer, integer DEFAULT 0) RETURNS text
      LANGUAGE sql AS $$ SELECT 'defaulted'::text $$;
      SET search_path TO dbg_b, dbg_a, public;
    `,
    query: `SELECT dbg_pick(1) AS value`,
    expected: [
      [
        "value",
        {
          kind: "union",
          value: [
            { kind: "type", value: "string", type: "text" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});

test("allows heterogeneous arguments for any variadic functions in JSON", async () => {
  await testQuery({
    query: `SELECT json_build_object('value', concat(1, true)) AS payload`,
    expected: [
      [
        "payload",
        {
          kind: "object",
          value: [
            [
              "value",
              {
                kind: "union",
                value: [
                  { kind: "type", value: "string", type: "text" },
                  { kind: "type", value: "null", type: "null" },
                ],
              },
            ],
          ],
        },
      ],
    ],
  });
});

test("keeps array function inference safe for overridden internal array casts", async () => {
  await testQuery({
    overrides: { types: { _int4: "Ints" } },
    query: `SELECT json_build_object(
      'values', array_append(ARRAY[1]::pg_catalog._int4, 2)
    ) AS payload`,
    expected: [
      [
        "payload",
        {
          kind: "object",
          value: [
            [
              "values",
              {
                kind: "union",
                value: [
                  {
                    kind: "array",
                    value: { kind: "type", value: "unknown", type: "unknown" },
                  },
                  { kind: "type", value: "null", type: "null" },
                ],
              },
            ],
          ],
        },
      ],
    ],
  });
});

test("uses array_fill's element argument and explicit dimensions", async () => {
  await testQuery({
    query: `
      SELECT json_build_object(
        'items', array_fill('x'::text, ARRAY[2, 2])
      ) AS payload
    `,
    expected: [
      [
        "payload",
        {
          kind: "object",
          value: [
            [
              "items",
              {
                kind: "union",
                value: [
                  {
                    kind: "array",
                    value: {
                      kind: "array",
                      value: { kind: "type", value: "string", type: "text" },
                    },
                  },
                  { kind: "type", value: "null", type: "null" },
                ],
              },
            ],
          ],
        },
      ],
    ],
  });
});

test("does not treat uncast string literals as exact overload argument types", async () => {
  await testQuery({
    schema: `
      CREATE FUNCTION dbg_string(text) RETURNS boolean
      LANGUAGE sql AS $$ SELECT true $$;
      CREATE FUNCTION dbg_string(uuid) RETURNS text
      LANGUAGE sql AS $$ SELECT 'uuid'::text $$;
    `,
    query: `
      SELECT
        dbg_string('00000000-0000-0000-0000-000000000000') AS plain,
        dbg_string('00000000-0000-0000-0000-000000000000'::uuid) AS casted
    `,
    expected: [
      [
        "plain",
        {
          kind: "union",
          value: [
            { kind: "type", value: "boolean", type: "bool" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
      [
        "casted",
        {
          kind: "union",
          value: [
            { kind: "type", value: "string", type: "text" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});

test("preserves JSON aggregate payloads in SQL array constructors", async () => {
  await testQuery({
    query: `SELECT ARRAY[json_agg(1)] AS vals`,
    expected: [
      [
        "vals",
        {
          kind: "array",
          value: {
            kind: "union",
            value: [
              {
                kind: "array",
                value: {
                  kind: "literal",
                  value: "1",
                  base: { kind: "type", value: "number", type: "int4" },
                },
              },
              { kind: "type", value: "null", type: "null" },
            ],
          },
        },
      ],
    ],
  });
});

test("applies scalar type overrides to uniquely named calls in arrays", async () => {
  await testQuery({
    schema: `
      CREATE FUNCTION public.dbg_one_uuid(x uuid) RETURNS uuid
      LANGUAGE sql AS $$ SELECT x $$;
    `,
    overrides: { types: { uuid: "UUID" } },
    query: `SELECT ARRAY[public.dbg_one_uuid(x => gen_random_uuid())] AS ids`,
    expected: [
      [
        "ids",
        {
          kind: "array",
          value: {
            kind: "union",
            value: [
              { kind: "type", value: "UUID", type: "uuid" },
              { kind: "type", value: "null", type: "null" },
            ],
          },
        },
      ],
    ],
  });
});

test("keeps array-return alternatives conservative in CASE unions", async () => {
  await testQuery({
    schema: `
      CREATE FUNCTION dbg_array() RETURNS int[]
      LANGUAGE sql AS $$ SELECT ARRAY[2] $$;
    `,
    query: `SELECT CASE WHEN random() > 0.5 THEN ARRAY[1] ELSE dbg_array() END AS vals`,
    expected: [
      [
        "vals",
        {
          kind: "union",
          value: [
            {
              kind: "array",
              value: {
                kind: "literal",
                value: "1",
                base: { kind: "type", value: "number", type: "int4" },
              },
            },
            {
              kind: "array",
              value: {
                kind: "union",
                value: [
                  { kind: "type", value: "unknown", type: "unknown" },
                  { kind: "type", value: "null", type: "null" },
                ],
              },
            },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});

test("uses the qualified schema when same-named functions return different shapes", async () => {
  await testQuery({
    schema: `
      CREATE FUNCTION public.dbg_shape() RETURNS int
      LANGUAGE sql AS $$ SELECT 2 $$;
      CREATE SCHEMA dbg_hidden;
      CREATE FUNCTION dbg_hidden.dbg_shape() RETURNS int[]
      LANGUAGE sql AS $$ SELECT ARRAY[2] $$;
    `,
    query: `SELECT ARRAY[dbg_hidden.dbg_shape()] AS vals`,
    expected: [
      [
        "vals",
        {
          kind: "array",
          value: {
            kind: "union",
            value: [
              {
                kind: "array",
                value: {
                  kind: "union",
                  value: [
                    { kind: "type", value: "unknown", type: "unknown" },
                    { kind: "type", value: "null", type: "null" },
                  ],
                },
              },
              { kind: "type", value: "null", type: "null" },
            ],
          },
        },
      ],
    ],
  });
});

test("matches function overloads with array arguments by argument type OID", async () => {
  await testQuery({
    schema: `
      CREATE FUNCTION dbg_shape(integer) RETURNS int
      LANGUAGE sql AS $$ SELECT 2 $$;
      CREATE FUNCTION dbg_shape(integer[]) RETURNS int[]
      LANGUAGE sql AS $$ SELECT $1 $$;
    `,
    query: `SELECT ARRAY[dbg_shape(ARRAY[ARRAY[2]])] AS vals`,
    expected: [
      [
        "vals",
        {
          kind: "array",
          value: {
            kind: "union",
            value: [
              {
                kind: "array",
                value: {
                  kind: "union",
                  value: [
                    { kind: "type", value: "unknown", type: "unknown" },
                    { kind: "type", value: "null", type: "null" },
                  ],
                },
              },
              { kind: "type", value: "null", type: "null" },
            ],
          },
        },
      ],
    ],
  });
});

test("keeps named calls unknown when overload names cannot be resolved", async () => {
  await testQuery({
    schema: `
      CREATE FUNCTION dbg_named(a integer, b integer[]) RETURNS int[]
      LANGUAGE sql AS $$ SELECT b $$;
      CREATE FUNCTION dbg_named(x integer[], y integer) RETURNS int
      LANGUAGE sql AS $$ SELECT y $$;
    `,
    query: `SELECT ARRAY[dbg_named(b => ARRAY[2], a => 1)] AS vals`,
    expected: [
      [
        "vals",
        {
          kind: "array",
          value: {
            kind: "union",
            value: [
              { kind: "type", value: "unknown", type: "unknown" },
              { kind: "type", value: "null", type: "null" },
            ],
          },
        },
      ],
    ],
  });
});

test("keeps explicit variadic calls unknown when the array signature is ambiguous", async () => {
  await testQuery({
    schema: `
      CREATE FUNCTION dbg_variadic(VARIADIC items integer[]) RETURNS int[]
      LANGUAGE sql AS $$ SELECT items $$;
      CREATE FUNCTION dbg_variadic(anyarray) RETURNS int
      LANGUAGE sql AS $$ SELECT 2 $$;
    `,
    query: `SELECT ARRAY[dbg_variadic(VARIADIC ARRAY[2])] AS vals`,
    expected: [
      [
        "vals",
        {
          kind: "array",
          value: {
            kind: "union",
            value: [
              { kind: "type", value: "unknown", type: "unknown" },
              { kind: "type", value: "null", type: "null" },
            ],
          },
        },
      ],
    ],
  });
});

test("infers polymorphic array function returns from their array argument", async () => {
  await testQuery({
    query: `SELECT ARRAY[array_append(ARRAY[1], 2)] AS vals`,
    expected: [
      [
        "vals",
        {
          kind: "array",
          value: {
            kind: "union",
            value: [
              {
                kind: "array",
                value: {
                  kind: "union",
                  value: [
                    {
                      kind: "literal",
                      value: "1",
                      base: { kind: "type", value: "number", type: "int4" },
                    },
                    {
                      kind: "literal",
                      value: "2",
                      base: { kind: "type", value: "number", type: "int4" },
                    },
                  ],
                },
              },
              { kind: "type", value: "null", type: "null" },
            ],
          },
        },
      ],
    ],
  });
});

test("widens literals for polymorphic functions that can replace array elements", async () => {
  await testQuery({
    query: `SELECT ARRAY[array_replace(ARRAY[1], 1, 2)] AS vals`,
    expected: [
      [
        "vals",
        {
          kind: "array",
          value: {
            kind: "union",
            value: [
              {
                kind: "array",
                value: { kind: "type", value: "number", type: "int4" },
              },
              { kind: "type", value: "null", type: "null" },
            ],
          },
        },
      ],
    ],
  });
});

test("widens literals for polymorphic scalar function returns", async () => {
  await testQuery({
    query: `SELECT lag(1, 1, 2) OVER () AS value`,
    expected: [
      [
        "value",
        {
          kind: "union",
          value: [
            { kind: "type", value: "number", type: "int4" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});

test("uses PostgreSQL's described type when polymorphic scalar args are coerced", async () => {
  await testQuery({
    query: `SELECT lag(1, 1, 2::bigint) OVER () AS value`,
    expected: [
      [
        "value",
        {
          kind: "union",
          value: [
            { kind: "type", value: "string", type: "int8" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});

test("uses the argument tied to a polymorphic scalar return", async () => {
  await testQuery({
    schema: `
      CREATE FUNCTION dbg_poly(integer, anyelement) RETURNS anyelement
      LANGUAGE sql AS $$ SELECT $2 $$;
    `,
    query: `SELECT dbg_poly(1, true) AS value`,
    expected: [
      [
        "value",
        {
          kind: "union",
          value: [
            { kind: "type", value: "boolean", type: "bool" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});

test("does not treat PostgreSQL's scalar name type as an array", async () => {
  await testQuery({
    query: `SELECT ARRAY[pg_catalog.current_schema()] AS vals`,
    expected: [
      [
        "vals",
        {
          kind: "array",
          value: {
            kind: "union",
            value: [
              { kind: "type", value: "unknown", type: "name" },
              { kind: "type", value: "null", type: "null" },
            ],
          },
        },
      ],
    ],
  });
});

test("does not treat a same-named user function as a pg_catalog special form", async () => {
  await testQuery({
    schema: `
      CREATE FUNCTION public.json_build_object(integer) RETURNS int[]
      LANGUAGE sql AS $$ SELECT ARRAY[2] $$;
    `,
    query: `SELECT ARRAY[json_build_object(1)] AS vals`,
    expected: [
      [
        "vals",
        {
          kind: "array",
          value: {
            kind: "union",
            value: [
              {
                kind: "array",
                value: {
                  kind: "union",
                  value: [
                    { kind: "type", value: "unknown", type: "unknown" },
                    { kind: "type", value: "null", type: "null" },
                  ],
                },
              },
              { kind: "type", value: "null", type: "null" },
            ],
          },
        },
      ],
    ],
  });
});

test("uses the described array element type after PostgreSQL type coercion", async () => {
  await testQuery({
    schema: `
      CREATE FUNCTION dbg_int() RETURNS int
      LANGUAGE sql AS $$ SELECT 2 $$;
    `,
    query: `SELECT ARRAY[dbg_int(), 2::bigint] AS vals`,
    expected: [
      [
        "vals",
        {
          kind: "array",
          value: {
            kind: "union",
            value: [
              { kind: "type", value: "string", type: "int8" },
              { kind: "type", value: "null", type: "null" },
            ],
          },
        },
      ],
    ],
  });
});

test("drops an array literal after PostgreSQL coerces it to another base type", async () => {
  await testQuery({
    query: `SELECT ARRAY[1, 2::bigint] AS vals`,
    expected: [
      [
        "vals",
        {
          kind: "array",
          value: { kind: "type", value: "string", type: "int8" },
        },
      ],
    ],
  });
});

test("does not apply a JSON array element type to unknown object fields", async () => {
  await testQuery({
    schema: `
      CREATE TYPE dbg_pair AS (id int, label text);
      CREATE FUNCTION dbg_pair_fn() RETURNS dbg_pair
      LANGUAGE sql AS $$ SELECT ROW(1, 'pair')::dbg_pair $$;
    `,
    query: `SELECT ARRAY[json_build_object('id', 1, 'v', dbg_pair_fn())] AS objs`,
    expected: [
      [
        "objs",
        {
          kind: "array",
          value: {
            kind: "object",
            value: [
              [
                "id",
                {
                  kind: "literal",
                  value: "1",
                  base: { kind: "type", value: "number", type: "int4" },
                },
              ],
              [
                "v",
                {
                  kind: "union",
                  value: [
                    { kind: "type", value: "unknown", type: "dbg_pair" },
                    { kind: "type", value: "null", type: "null" },
                  ],
                },
              ],
            ],
          },
        },
      ],
    ],
  });
});

test("keeps unsupported composite array elements as unknown", async () => {
  await testQuery({
    schema: `
      CREATE TYPE dbg_pair AS (id int, label text);
      CREATE FUNCTION dbg_pair_fn() RETURNS dbg_pair
      LANGUAGE sql AS $$ SELECT ROW(1, 'pair')::dbg_pair $$;
    `,
    query: `SELECT ARRAY[dbg_pair_fn()] AS vals`,
    expected: [
      [
        "vals",
        {
          kind: "array",
          value: {
            kind: "union",
            value: [
              { kind: "type", value: "unknown", type: "dbg_pair" },
              { kind: "type", value: "null", type: "null" },
            ],
          },
        },
      ],
    ],
  });
});

test("uses explicit overrides for unsupported composite array elements", async () => {
  await testQuery({
    schema: `
      CREATE TYPE dbg_pair AS (id int, label text);
      CREATE FUNCTION dbg_pair_fn() RETURNS dbg_pair
      LANGUAGE sql AS $$ SELECT ROW(1, 'pair')::dbg_pair $$;
    `,
    overrides: { types: { dbg_pair: "Pair" } },
    query: `SELECT ARRAY[dbg_pair_fn()] AS vals`,
    expected: [
      [
        "vals",
        {
          kind: "array",
          value: {
            kind: "union",
            value: [
              { kind: "type", value: "Pair", type: "dbg_pair" },
              { kind: "type", value: "null", type: "null" },
            ],
          },
        },
      ],
    ],
  });
});

test("falls back to the scalar type when a subquery infers a nullable array", async () => {
  await testQuery({
    query: `SELECT (SELECT 'x:' || gen_random_uuid() FROM member LIMIT 1) AS key`,
    expected: [
      [
        "key",
        {
          kind: "union",
          value: [
            { kind: "type", value: "string", type: "text" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});
