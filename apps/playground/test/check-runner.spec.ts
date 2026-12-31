import childProcess from "node:child_process";
import { once } from "node:events";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import dedent from "dedent";
import { build } from "vite";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { CheckRunner } from "../src/api/check-runner";
import type { startLockedProcess } from "../src/api/locked-process";
import { PlaygroundChecker } from "../src/checker/checker";
import { examples } from "../src/examples";

const outDir = path.resolve(import.meta.dirname, "../dist/check-runner");
const builtFolder = path.join(outDir, "functions/check.func");
const schema = "CREATE TABLE person (id int NOT NULL);";
const code = "sql<{ id: number }>`SELECT id FROM person`;";
const endless = { schema: "DO 'BEGIN LOOP END LOOP; END';", code };
const busy = {
  failure: "The playground is busy right now. Try again in a moment.",
  isBusy: true,
};

beforeAll(async () => {
  const configFile = path.resolve(import.meta.dirname, "../vite.api.config.ts");
  await build({ configFile, build: { outDir }, logLevel: "error" });
});

describe("CheckRunner", { timeout: 120_000 }, () => {
  let Runner: typeof CheckRunner;
  let runner: CheckRunner;

  beforeAll(async () => {
    ({ CheckRunner: Runner } = await importBuilt<{ CheckRunner: typeof CheckRunner }>(
      "check-runner.mjs",
    ));

    runner = new Runner({ maxCheckSeconds: 60, maxWaitSeconds: 60 });
  });

  afterAll(() => {
    runner.close();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    syncBuiltinESMExports();
  });

  it.each(examples)("should find what the page finds in the example $name", async (example) => {
    // ACT
    const reply = await runner.run(example);

    // ASSERT
    expect(reply).toEqual({ result: await new PlaygroundChecker().check(example) });
  });

  it.each([
    "RESET SESSION AUTHORIZATION",
    "SET SESSION AUTHORIZATION postgres",
    "SET ROLE postgres",
  ])("should keep the files of the server from a schema that runs %s", async (statement) => {
    // ARRANGE
    const readFile = (file: string) => dedent`
        ${statement};
        DO $$ BEGIN RAISE EXCEPTION '%', pg_read_file('${file}'); END $$;
      `;

    const serverFile = path.join(builtFolder, "check-process.mjs");

    // ACT
    const ownFile = await runner.run({ schema: readFile("PG_VERSION"), code });
    const otherFile = await runner.run({ schema: readFile(serverFile), code });

    // ASSERT
    expect(ownFile).toMatchObject({ result: { kind: "schema-error", message: "19\n" } });
    expect(otherFile).toMatchObject({
      result: {
        kind: "schema-error",
        message: `could not open file "${serverFile}" for reading: No such file or directory`,
      },
    });
  });

  it("should give each check a process of its own", async () => {
    // ARRANGE
    const marked = {
      schema: dedent`
        DO $$ BEGIN
          EXECUTE format('CREATE TYPE mark AS ENUM (%L)', gen_random_uuid());
        END $$;
        CREATE TABLE marked (mark mark NOT NULL);
      `,
      code: "sql`SELECT mark FROM marked`;",
    };

    // ACT
    const marks: unknown[] = [];

    for (let check = 0; check < 5; check++) {
      const reply = await runner.run(marked);
      marks.push("result" in reply && "types" in reply.result && reply.result.types[0].type);
    }

    // ASSERT
    expect(marks).toEqual(Array(5).fill(expect.stringMatching(/^\{ mark: '[\w-]{36}' \}$/)));
    expect(new Set(marks).size).toBe(5);
  });

  it("should check up to a hundred queries at once", async () => {
    // ACT
    const reply = await runner.run({ schema, code: `${code}\n`.repeat(101) });

    // ASSERT
    expect(reply).toEqual({
      failure: "The playground checks up to 100 queries at once, and this has 101.",
    });
  });

  it("should answer a check while two others never end", async () => {
    // ARRANGE
    const runner = new Runner({ maxCheckSeconds: 60, maxWaitSeconds: 60 });
    const stuck = [runner.run(endless), runner.run(endless)];

    // ACT
    const first = await Promise.race([...stuck, runner.run({ schema, code })]);
    runner.close();

    // ASSERT
    expect(first).toMatchObject({ result: { kind: "checked", messages: [] } });
  });

  it("should keep the time limit when the option is undefined", async () => {
    // ARRANGE
    const runner = new Runner({ processes: 1, maxCheckSeconds: undefined, maxWaitSeconds: 60 });

    // ACT
    const reply = await runner.run({ schema, code });
    runner.close();

    // ASSERT
    expect(reply).toMatchObject({ result: { kind: "checked", messages: [] } });
  });

  it("should stop a check that never ends, and then run the next one", async () => {
    // ARRANGE
    const runner = new Runner({ processes: 1, maxCheckSeconds: 2, maxWaitSeconds: 60 });

    // ACT
    const replies = await Promise.all([runner.run(endless), runner.run(endless)]);
    runner.close();

    // ASSERT
    const failure = "The check took more than 2 seconds, so it was stopped.";
    expect(replies).toEqual([{ failure }, { failure }]);
  });

  it.each([
    [
      "uses too much memory",
      "SELECT repeat('x', 100000) FROM generate_series(1, 10000);",
      "The check stopped before it was done.",
    ],
    [
      "gives a very long answer",
      "DO $$ BEGIN RAISE EXCEPTION '%', repeat('x', 1000000); END $$;",
      "The check found too much to show.",
    ],
    [
      "gives a very long error while SafeQL reads the schema",
      dedent`
        ALTER FUNCTION pg_catalog.pg_get_viewdef(oid) RENAME TO original;
        CREATE FUNCTION pg_catalog.pg_get_viewdef(oid) RETURNS text LANGUAGE plpgsql
          AS $$ BEGIN RAISE EXCEPTION '%', repeat('x', 1000000); END $$;
        CREATE VIEW one AS SELECT 1;
      `,
      "The check found too much to show.",
    ],
  ])("should say so when a check %s", async (_, schema, failure) => {
    // ACT
    const reply = await runner.run({ schema, code });

    // ASSERT
    expect(reply).toEqual({ failure });
  });

  it("should turn a check away at once when too many are waiting", async () => {
    // ARRANGE
    const runner = new Runner({ maxWaitSeconds: 60 });
    const waiting = Array.from({ length: 20 }, () => runner.run({ schema, code }));

    // ACT
    const first = await Promise.race([...waiting, runner.run({ schema, code })]);
    runner.close();

    // ASSERT
    expect(first).toEqual(busy);
  });

  it("should turn a check away when no process is free for too long", async () => {
    // ARRANGE
    const runner = new Runner({ maxWaitSeconds: 0.01 });

    // ACT
    const reply = await runner.run({ schema, code });
    runner.close();

    // ASSERT
    expect(reply).toEqual(busy);
  });

  it("should turn a check away after it is closed, even with a process ready", async () => {
    // ARRANGE
    const fork = vi.spyOn(childProcess, "fork");
    syncBuiltinESMExports();
    const runner = new Runner({ processes: 1 });
    await once(fork.mock.results[0].value, "message");
    runner.close();

    // ACT
    const reply = await runner.run({ schema, code });

    // ASSERT
    expect(reply).toEqual(busy);
  });
});

describe("startLockedProcess", () => {
  let start: typeof startLockedProcess;

  beforeAll(async () => {
    ({ startLockedProcess: start } = await importBuilt<{
      startLockedProcess: typeof startLockedProcess;
    }>("locked-process.mjs"));
  });

  it("should keep the code it runs from the network, other files, programs, the environment and too much memory or time", async () => {
    // ARRANGE
    vi.stubEnv("SERVER_SECRET", "secret");

    // ACT
    const child = start(path.join(import.meta.dirname, "locked-process/probe.mjs"));
    const [{ outcomes, env, cpuSeconds }] = await once(child, "message");
    child.kill();

    // ASSERT
    const noText = "Code generation from strings disallowed for this context";
    const noNetwork = "This process can't use the network";

    expect(outcomes).toEqual({
      "read a file outside its folder": "ERR_ACCESS_DENIED",
      "write a file in its folder": "ERR_ACCESS_DENIED",
      "start a program": "ERR_ACCESS_DENIED",
      "start a worker": "ERR_ACCESS_DENIED",
      "run text with eval": noText,
      "run text with Function": noText,
      "use a gigabyte of memory": "WebAssembly.Memory(): could not allocate memory",
      "use two gigabytes in buffers":
        process.platform === "linux" ? expect.stringMatching(/allocat/) : "allowed",
      "fetch a page": noNetwork,
      "send an HTTP request": noNetwork,
      "open a connection": noNetwork,
      "listen for connections": noNetwork,
      "send a UDP message": noNetwork,
      "listen for UDP messages": noNetwork,
      "look up a host": noNetwork,
      "look up a host with a promise": noNetwork,
      "ask a DNS server": noNetwork,
      "ask a DNS server with a promise": noNetwork,
    });
    expect(env).not.toHaveProperty("SERVER_SECRET");
    expect(cpuSeconds).toBe(20);
  });

  it("should end a check process soon after the server is gone", async () => {
    // ARRANGE
    const child = start(path.join(builtFolder, "check-process.mjs"));
    await once(child, "message");

    // ACT
    child.disconnect();
    const exit = once(child, "exit", { signal: AbortSignal.timeout(2000) });

    // ASSERT
    await expect(exit).resolves.toEqual([0, null]);
  });
});

function importBuilt<T>(file: string): Promise<T> {
  return import(/* @vite-ignore */ path.join(builtFolder, file));
}
