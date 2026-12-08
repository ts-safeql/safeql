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
