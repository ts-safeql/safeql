import childProcess from "node:child_process";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import dedent from "dedent";
import { build } from "vite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CheckRunner } from "../src/api/check-runner";
import { createEndpoint, type Endpoint } from "../src/api/endpoint";
import type { PlaygroundFiles } from "../src/checker/checker";
import { readShareLink } from "../src/share-link";
import host from "../vercel.json" with { type: "json" };

const outDir = path.resolve(import.meta.dirname, "../dist/endpoint");
const functionFolder = path.join(outDir, "functions/check.func");
const url = "https://playground.test/check";
const schema = "CREATE TABLE person (id int NOT NULL, name text);";
const code = "sql<{ id: number }>`SELECT id FROM person`;";
const form = "application/x-www-form-urlencoded";
const json = "application/json";

beforeAll(async () => {
  const configFile = path.resolve(import.meta.dirname, "../vite.api.config.ts");
  await build({ configFile, build: { outDir }, logLevel: "error" });
});

describe("endpoint", { timeout: 120_000 }, () => {
  let runner: CheckRunner;
  let answer: Endpoint;

  beforeAll(async () => {
    const { CheckRunner: Runner } = await importBuilt<{ CheckRunner: typeof CheckRunner }>(
      "check-runner.mjs",
    );

    runner = new Runner({ maxCheckSeconds: 60, maxWaitSeconds: 60 });
    answer = createEndpoint(runner);
  });

  afterAll(() => {
    runner.close();
  });

  it("should list the problems, the types, the fixed code and a link to the page", async () => {
    // ARRANGE
    const code = dedent`
      sql<{ name: string }>\`SELECT name FROM person\`;
      sql\`SELECT xyz FROM person\`;
      sql\`SELECT id FROM person\`;
    `;

    // ACT
    const response = await answer(post(new URLSearchParams({ schema, code })));
    const [text, link] = (await response.text()).split("\nOpen in the playground: ");

    // ASSERT
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(text).toBe(
      dedent`
        3 problems

        Line 1 (fixed below): Type annotation doesn't match the query (- annotation, + query):

          {
        -   name: string;
        +   name: string | null;
          }

        Line 2: Invalid Query: column "xyz" does not exist

        Line 3 (fixed below): Query is missing type annotation. Fix with:

          { id: number }

        Types from PostgreSQL

        Line 1: { name: string | null }
        Line 3: { id: number }

        Fixed code

        sql<{ name: string | null }>\`SELECT name FROM person\`;
        sql\`SELECT xyz FROM person\`;
        sql<{ id: number }>\`SELECT id FROM person\`;
      ` + "\n",
    );
    expect(link).toMatch(/^https:\/\/playground\.test\/#/);
    expect(readShareLink(link)).toEqual({ schema, code });
  });

  it("should say so when the code has no problems", async () => {
    // ACT
    const response = await answer(post(new URLSearchParams({ schema, code })));

    // ASSERT
    expect(await response.text()).toMatch(
      /^No problems found\n\nTypes from PostgreSQL\n\nLine 1: \{ id: number \}\n\nOpen in the playground: \S+\n$/,
    );
  });

  it("should say which line of the schema is wrong", async () => {
    // ARRANGE
    const wrongSchema = `${schema}\nCREATE TABEL team (id int);`;

    // ACT
    const response = await answer(post(new URLSearchParams({ schema: wrongSchema, code })));

    // ASSERT
    expect(await response.text()).toMatch(
      /^1 problem\n\nSchema, line 2: syntax error at or near "TABEL"\n\nOpen/,
    );
  });

  it("should take JSON, and answer in JSON when the request asks for it", async () => {
    // ARRANGE
    const code = "sql<{ name: string }>`SELECT name FROM person`;";
    const request = post(JSON.stringify({ schema, code }), { "content-type": json, accept: json });

    // ACT
    const response = await answer(request);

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
      types: [{ line: 1, type: "{ name: string | null }" }],
      fixedCode: "sql<{ name: string | null }>`SELECT name FROM person`;",
      link: expect.stringContaining("https://playground.test/#"),
    });
  });

  it.each([
    ["form fields", (files: PlaygroundFiles) => new URLSearchParams({ ...files }), form],
    ["JSON", (files: PlaygroundFiles) => JSON.stringify(files), json],
  ])("should check files with a byte order mark in %s", async (_, createBody, type) => {
    // ARRANGE
    const body = createBody({
      schema: `\uFEFF${schema}`,
      code: "\uFEFFsql`SELECT xyz FROM person`;",
    });

    // ACT
    const response = await answer(post(body, { "content-type": type }));

    // ASSERT
    expect(await response.text()).toMatch(
      /^1 problem\n\nLine 1: Invalid Query: column "xyz" does not exist\n/,
    );
  });

  it("should check uploaded files", async () => {
    // ARRANGE
    const body = new FormData();
    body.append("schema", new File([schema], "schema.sql"));
    body.append("code", new File([code], "query.ts"));

    // ACT
    const response = await answer(post(body));

    // ASSERT
    expect(await response.text()).toMatch(/^No problems found\n\nTypes from PostgreSQL\n/);
  });

  it("should check files with up to 200,000 characters", async () => {
    // ARRANGE
    const longest = code.padEnd(200_000 - schema.length);

    // ACT
    const responses = await Promise.all(
      [longest, `${longest} `].map((code) => answer(post(new URLSearchParams({ schema, code })))),
    );

    // ASSERT
    expect(responses.map(({ status }) => status)).toEqual([200, 413]);
    expect(await responses[1].text()).toBe(
      "The schema and the code can have up to 200,000 characters together.\n",
    );
  });
});

describe("endpoint, without a check", () => {
  it.each([
    ["has no code", new URLSearchParams({ schema }), form],
    ["has no content type", new TextEncoder().encode("SELECT 1"), ""],
    ["has JSON that is cut short", '{"schema": "', json],
    ["has JSON without fields", "null", json],
    ["has a number as its code", JSON.stringify({ schema, code: 1 }), json],
  ])("should say what is missing when a request %s", async (_, body, type) => {
    // ARRANGE
    const { answer, run } = createStubbedEndpoint({ failure: "unused" });

    // ACT
    const response = await answer(post(body, { "content-type": type }));

    // ASSERT
    expect(response.status).toBe(400);
    expect(await response.text()).toBe(
      'Send "schema" and "code", as form fields or as JSON. The guide is at https://playground.test/check\n',
    );
    expect(run).not.toHaveBeenCalled();
  });

  it.each([
    ["the check fails", { failure: "The check stopped before it was done." }, 422],
    ["the playground is busy", { failure: "The playground is busy.", isBusy: true }, 503],
  ])("should answer with the reply of the runner when %s", async (_, reply, status) => {
    // ARRANGE
    const { answer, run } = createStubbedEndpoint(reply);
    const body = new URLSearchParams({ schema, code });

    // ACT
    const text = await answer(post(body));
    const inJson = await answer(post(body, { accept: json }));

    // ASSERT
    expect([text.status, inJson.status]).toEqual([status, status]);
    expect(await text.text()).toBe(`${reply.failure}\n`);
    expect(await inJson.json()).toEqual({ error: reply.failure });
    expect(run).toHaveBeenCalledWith({ schema, code });
  });

  it("should read the content type and the accept header in any case", async () => {
    // ARRANGE
    const { answer, run } = createStubbedEndpoint({ failure: "The check failed." });
    const headers = { "content-type": "Application/JSON", accept: "Application/JSON" };

    // ACT
    const response = await answer(post(JSON.stringify({ schema, code }), headers));

    // ASSERT
    expect(run).toHaveBeenCalledWith({ schema, code });
    expect(await response.json()).toEqual({ error: "The check failed." });
  });

  it("should explain itself to a reader", async () => {
    // ARRANGE
    const { answer } = createStubbedEndpoint({ failure: "unused" });

    // ACT
    const response = await answer(new Request(url));

    // ASSERT
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("curl https://playground.test/check");
  });

  it("should turn away a method it doesn't know", async () => {
    // ARRANGE
    const { answer } = createStubbedEndpoint({ failure: "unused" });

    // ACT
    const response = await answer(new Request(url, { method: "DELETE" }));

    // ASSERT
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("GET, HEAD, POST");
  });
});

describe("Vercel build", () => {
  it("should check files in locked processes", async () => {
    // ARRANGE
    const fork = vi.spyOn(childProcess, "fork");
    syncBuiltinESMExports();
    const { handler } = await readJson("functions/check.func/.vc-config.json");

    // ACT
    const { default: api } = await importBuilt<{ default: { fetch: Endpoint } }>(handler);
    const response = await api.fetch(new Request(url));

    // ASSERT
    expect(response.status).toBe(200);
    expect(fork).toHaveBeenCalledWith(
      path.join(functionFolder, "check-process.mjs"),
      expect.objectContaining({
        execPath: "/bin/sh",
        execArgv: expect.arrayContaining(["--permission"]),
      }),
    );
  });

  it("should have a page that shows the API and links to its guide", async () => {
    // ARRANGE
    const root = path.resolve(import.meta.dirname, "..");
    const output = path.join(root, ".vercel/output");
    await fs.rm(output, { recursive: true, force: true });

    // ACT
    childProcess.execSync("pnpm build:vercel", {
      cwd: root,
      env: { ...process.env, NODE_ENV: "production" },
      stdio: "pipe",
    });

    // ASSERT
    const html = await fs.readFile(path.join(output, "static/index.html"), "utf8");
    const scriptFile = html.match(/<script [^>]*src="([^"]+)"/)![1];
    const script = await fs.readFile(path.join(output, "static", scriptFile), "utf8");
    const guide = html.match(/<a href="([^"]+)"/)![1];
    const { routes } = JSON.parse(await fs.readFile(path.join(output, "config.json"), "utf8"));
    expect(script.includes("--data-urlencode")).toBe(true);
    expect(guide).toMatch(new RegExp(`^${routes.at(-1).src}$`));
    expect(routes.at(-1).dest).toBe("/check");
  });

  it("should send the headers of the page with every response", async () => {
    // ACT
    const { routes } = await readJson("config.json");

    // ASSERT
    const [{ key, value }] = host.headers[0].headers;
    expect(key).toBe("Content-Security-Policy");
    expect(routes.slice(0, 2)).toEqual([
      { src: "/(.*)", headers: { [key]: value }, continue: true },
      { handle: "filesystem" },
    ]);
  });
});

function createStubbedEndpoint(reply: Awaited<ReturnType<CheckRunner["run"]>>) {
  const run = vi.fn(async () => reply);
  return { answer: createEndpoint({ run }), run };
}

function post(body: BodyInit, headers?: Record<string, string>): Request {
  return new Request(url, { method: "POST", headers, body });
}

async function readJson(file: string) {
  return JSON.parse(await fs.readFile(path.join(outDir, file), "utf8"));
}

function importBuilt<T>(file: string): Promise<T> {
  return import(/* @vite-ignore */ path.join(functionFolder, file));
}
