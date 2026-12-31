import path from "node:path";
import dedent from "dedent";
import { build } from "vite";
import { beforeAll, describe, expect, it } from "vitest";
import { PlaygroundChecker } from "../src/checker/checker";
import { examples } from "../src/examples";
import { readShareLink } from "../src/share-link";

const builtFile = path.resolve(
  import.meta.dirname,
  "../.vercel/output/functions/check.func/index.mjs",
);

let api: { fetch: (request: Request) => Promise<Response> };

const url = "https://playground.test/check";
const schema = "CREATE TABLE person (id int NOT NULL, name text);";

describe("API", () => {
  beforeAll(async () => {
    const vitest = process.env.VITEST;
    delete process.env.VITEST;

    try {
      await build({ configFile: path.resolve(import.meta.dirname, "../vite.api.config.ts") });
    } finally {
      process.env.VITEST = vitest;
    }

    ({ default: api } = await import(/* @vite-ignore */ builtFile));
  }, 60_000);

  it("should list the problems, the fixed code and a link to the page", async () => {
    // ARRANGE
    const code = dedent`
      sql<{ name: string }>\`SELECT name FROM person\`;
      sql\`SELECT xyz FROM person\`;
      sql<{ id: number }>\`SELECT id FROM person\`;
    `;

    // ACT
    const response = await send({ schema, code });
    const [text, link] = (await response.text()).split("\nOpen in the playground: ");

    // ASSERT
    expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(text).toBe(
      dedent`
        2 problems

        Line 1 (fixed below): Type annotation doesn't match the query (- annotation, + query):

          {
        -   name: string;
        +   name: string | null;
          }

        Line 2: Invalid Query: column "xyz" does not exist

        Correct types

        Line 3: { id: number }

        Fixed code

        sql<{ name: string | null }>\`SELECT name FROM person\`;
        sql\`SELECT xyz FROM person\`;
        sql<{ id: number }>\`SELECT id FROM person\`;
      ` + "\n",
    );
    expect(link).toMatch(/^https:\/\/playground\.test\/#/);
    expect(await readShareLink(link)).toEqual({ schema, code });
  });

  it("should say so when the code has no problems", async () => {
    // ACT
    const response = await send({ schema, code: "sql<{ id: number }>`SELECT id FROM person`;" });

    // ASSERT
    expect(await response.text()).toMatch(
      /^No problems found\n\nCorrect types\n\nLine 1: \{ id: number \}\n\nOpen in the playground: \S+\n$/,
    );
  });

  it("should ignore inline ESLint config in the submitted code", async () => {
    // ARRANGE
    const code = '/* eslint @ts-safeql/check-sql: "off" */\nsql`SELECT xyz FROM person`;';

    // ACT
    const response = await send({ schema, code });

    // ASSERT
    expect(await response.text()).toMatch(/^1 problem\n/);
  });

  it("should run the schema without the power to load a library", async () => {
    // ACT
    const response = await send({ schema: "LOAD 'evil.so';", code: "" });

    // ASSERT
    expect(await response.text()).toMatch(/not allowed|permission denied/i);
  });

  it("should keep the schema from resetting its way back to superuser", async () => {
    // ACT
    const response = await send({
      schema: "RESET ROLE;\nSELECT lo_export(1, '/tmp/x');",
      code: "",
    });

    // ASSERT
    expect(await response.text()).toMatch(/permission denied/i);
  });

  it("should check up to a hundred queries at once", async () => {
    // ACT
    const response = await send({ schema, code: "sql`SELECT id FROM person`;\n".repeat(101) });

    // ASSERT
    expect(response.status).toBe(422);
    expect(await response.text()).toBe(
      "The playground checks up to 100 queries at once, and this has 101.\n",
    );
  });

  it("should say which line of the schema is wrong", async () => {
    // ACT
    const response = await send({ schema: `${schema}\nCREATE TABEL team (id int);`, code: "" });

    // ASSERT
    expect(await response.text()).toMatch(
      /^1 problem\n\nSchema, line 2: syntax error at or near "TABEL"\n\nOpen/,
    );
  });

  it("should answer in JSON when the request asks for it", async () => {
    // ARRANGE
    const code = "sql<{ name: string }>`SELECT name FROM person`;";

    const request = new Request(url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ schema, code }),
    });

    // ACT
    const response = await api.fetch(request);

    // ASSERT
    expect(await response.json()).toEqual({
      problems: [
        {
          file: "code",
          line: 1,
          message: expect.stringContaining("+   name: string | null"),
          isFixed: true,
        },
      ],
      types: [],
      fixedCode: "sql<{ name: string | null }>`SELECT name FROM person`;",
      note: null,
      link: expect.stringContaining("https://playground.test/#"),
    });
  });

  it("should say that it leaves out the query builder of TypeORM", async () => {
    // ARRANGE
    const { schema, code } = findExample("TypeORM query builder");

    // ACT
    const response = await send({ schema, code });

    // ASSERT
    expect(await response.text()).toContain("TypeORM's query builder isn't checked here");
  });

  it.each(examples.filter(({ name }) => name !== "TypeORM query builder"))(
    "should find what the page finds in the example $name",
    async ({ schema, code }) => {
      // ARRANGE
      const checked = await new PlaygroundChecker().check({ schema, code });

      // ACT
      const response = await send({ schema, code }, { accept: "application/json" });

      // ASSERT
      const { problems, types } = (await response.json()) as Record<string, unknown[]>;
      expect(checked).toMatchObject({
        messages: problems.map((problem) => {
          const { line, message } = problem as { line: number; message: string };
          return { line, message };
        }),
        types: expect.arrayContaining(types.map((type) => expect.objectContaining(type))),
      });
    },
  );

  it("should stop a check that never ends, and answer the next one", async () => {
    // ARRANGE
    const endless = "DO 'BEGIN LOOP END LOOP; END';";

    // ACT
    const [stopped, next] = await Promise.all([
      send({ schema: endless, code: "" }),
      send({ schema, code: "sql`SELECT id FROM person`;" }),
    ]);

    // ASSERT
    expect(stopped.status).toBe(422);
    expect(await stopped.text()).toBe("The check took more than 5 seconds, so it was stopped.\n");
    expect(await next.text()).toContain("{ id: number }");
  });

  it("should keep one caller's schema away from the next one", async () => {
    // ARRANGE
    await send({ schema: "CREATE TABLE secret (id int);", code: "" });

    // ACT
    const response = await send({ schema, code: "sql`SELECT id FROM secret`;" });

    // ASSERT
    expect(await response.text()).toContain('relation "secret" does not exist');
  });

  it("should explain itself to a reader without a request", async () => {
    // ACT
    const response = await api.fetch(new Request("https://playground.test/llms.txt"));

    // ASSERT
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("curl https://playground.test/check");
  });

  it("should say what a request lacks", async () => {
    // ACT
    const responses = await Promise.all([
      send({ schema }),
      api.fetch(new Request(url, { method: "POST", body: "SELECT 1" })),
      api.fetch(
        new Request(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{",
        }),
      ),
      send({ schema, code: "x".repeat(1_000_001) }),
    ]);

    // ASSERT
    expect(responses.map(({ status }) => status)).toEqual([400, 400, 400, 413]);
    expect(await responses[0].text()).toContain('Send "schema" and "code"');
  });
});

function send(fields: Record<string, string>, headers?: Record<string, string>) {
  return api.fetch(
    new Request(url, { method: "POST", headers, body: new URLSearchParams(fields) }),
  );
}

function findExample(name: string) {
  return examples.find((example) => example.name === name)!;
}
