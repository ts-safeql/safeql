import { createRequire } from "node:module";
import { afterEach, expect, test, vi } from "vitest";
import { setupGenerateTest } from "./generate.test-setup";

const parser = createRequire(import.meta.url)("libpg-query") as typeof import("libpg-query");
const testQuery = setupGenerateTest();

afterEach(() => {
  vi.restoreAllMocks();
});

test("uses described types as nullable when the parser cannot parse an upsert", async () => {
  vi.spyOn(parser, "parse").mockRejectedValue(new Error("unsupported syntax"));

  await testQuery({
    schema: `CREATE TABLE parser_fallback (id INTEGER PRIMARY KEY, name TEXT NOT NULL);`,
    query: `INSERT INTO parser_fallback (id, name) VALUES (1, 'name') ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name RETURNING id, name`,
    expected: [
      [
        "id",
        {
          kind: "union",
          value: [
            { kind: "type", value: "number", type: "int4" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
      [
        "name",
        {
          kind: "union",
          value: [
            { kind: "type", value: "string", type: "text" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
    unknownColumns: ["id", "name"],
  });
});

test("keeps described arrays nullable when the element type is any", async () => {
  vi.spyOn(parser, "parse").mockRejectedValue(new Error("unsupported syntax"));

  await testQuery({
    schema: "CREATE TEMP TABLE parser_fallback (id INTEGER);",
    query: "SELECT NULL::json[] AS payload",
    expected: [
      [
        "payload",
        {
          kind: "union",
          value: [
            {
              kind: "array",
              value: { kind: "type", value: "any", type: "json" },
            },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
    unknownColumns: ["payload"],
  });
});

test("uses the element override for described arrays", async () => {
  vi.spyOn(parser, "parse").mockRejectedValue(new Error("unsupported syntax"));

  await testQuery({
    query: "SELECT NULL::jsonb[] AS payload",
    overrides: { types: { jsonb: "Payload" } },
    expected: [
      [
        "payload",
        {
          kind: "union",
          value: [
            { kind: "array", value: { kind: "type", value: "Payload", type: "jsonb" } },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
    unknownColumns: ["payload"],
  });
});

test("retries parsing after a fallback result", async () => {
  const parse = vi.spyOn(parser, "parse").mockRejectedValueOnce(new Error("parser unavailable"));
  const query = "SELECT 12345 AS value";

  await testQuery({
    query,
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
    unknownColumns: ["value"],
  });
  await testQuery({
    query,
    expected: [
      [
        "value",
        { kind: "literal", value: "12345", base: { kind: "type", value: "number", type: "int4" } },
      ],
    ],
  });
  expect(parse).toHaveBeenCalledTimes(2);
});
