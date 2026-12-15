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

test("preserves known fields of JSON objects with unknown fields", async () => {
  await testQuery({
    schema: `
      CREATE FUNCTION dbg_json_identity(uuid) RETURNS uuid
      LANGUAGE sql AS $$ SELECT $1 $$;
    `,
    query: `SELECT json_build_object('n', 1, 'id', dbg_json_identity(gen_random_uuid())) AS payload`,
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
                  { kind: "type", value: "unknown", type: "unknown" },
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

test("replaces unknown array leaves without dropping dimensions or null elements", async () => {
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
                { kind: "type", value: "string", type: "uuid" },
              ],
            },
          },
        },
      ],
    ],
  });
});

test("uses the element type override when replacing unknown array leaves", async () => {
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
