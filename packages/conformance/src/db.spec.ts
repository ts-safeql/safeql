import { describe, expect, it } from "vitest";
import {
  RefusedServerError,
  generateThrowawayDatabaseName,
  checkServer,
  openPool,
  isPostgresError,
} from "./db.ts";
import { SERVER_URL, runWithSetupDatabase } from "./test-database.ts";

describe("checkServer", () => {
  it("should refuse the shared server's port outside CI, so local runs never use it", () => {
    // ARRANGE
    const url = "postgres://postgres@localhost:5432/postgres";

    // ACT
    const runGuard = () => checkServer(url, {});

    // ASSERT
    expect(runGuard).toThrow(RefusedServerError);
  });

  it("should treat a URL without a port as the shared server's port", () => {
    // ARRANGE
    const url = "postgres://postgres@localhost/postgres";

    // ACT
    const runGuard = () => checkServer(url, { CI: "1" });

    // ASSERT
    expect(runGuard).toThrow(RefusedServerError);
  });

  it("should accept port 5432 when CI is exactly true, as on the CI service container", () => {
    // ARRANGE
    const url = "postgres://postgres@localhost:5432/postgres";

    // ACT
    const server = checkServer(url, { CI: "true" });

    // ASSERT
    expect(server.port).toBe("5432");
  });

  it("should accept a throwaway cluster's port anywhere", () => {
    // ARRANGE
    const url = "postgres://postgres@localhost:55440/postgres";

    // ACT
    const server = checkServer(url, {});

    // ASSERT
    expect(server.port).toBe("55440");
  });
});

describe("generateThrowawayDatabaseName", () => {
  it("should fit PostgreSQL's 63-byte identifier limit for the longest group ids", () => {
    // ARRANGE
    const label = `safeql/${"x".repeat(200)}/c01`;

    // ACT
    const name = generateThrowawayDatabaseName(label);

    // ASSERT
    expect(name.length).toBeLessThanOrEqual(63);
    expect(name).toMatch(/^sq_conf_[a-z0-9_]+_[0-9a-f]{8}$/);
  });

  it("should give two runs of one group different databases", () => {
    // ARRANGE
    const label = "safeql/commands/base";

    // ACT
    const first = generateThrowawayDatabaseName(label);
    const second = generateThrowawayDatabaseName(label);

    // ASSERT
    expect(first).not.toBe(second);
  });
});

describe.skipIf(SERVER_URL === undefined)("runSetup against a server", () => {
  it("should keep a setup's search_path for every later session the engine opens", async () => {
    // ARRANGE
    const setup = "create schema extra; set search_path = extra, pg_catalog;";

    // ACT
    const searchPath = await runWithSetupDatabase({
      name: "setup-test",
      setup,
      use: async (db) => {
        const later = openPool(db.url, 1);

        try {
          const [row] = await later<
            { path: string }[]
          >`select current_setting('search_path') as path`;

          return row.path;
        } finally {
          await later.end();
        }
      },
    });

    // ASSERT
    expect(searchPath).toBe("extra, pg_catalog");
  });

  it("should fail on an extension the server lacks and say how to get it", async () => {
    // ACT
    const result = runWithSetupDatabase({
      name: "setup-test",
      setup: "create extension missing_extension",
      use: async () => undefined,
    });

    // ASSERT
    await expect(result).rejects.toThrow(/missing_extension.*\n.*pnpm db:up/);
  });
});

describe.skipIf(SERVER_URL === undefined)("runInSavepoint", () => {
  it("should return a syntax error and leave the transaction usable", async () => {
    // ACT
    const { error, rows } = await runWithSetupDatabase({
      name: "savepoint-test",
      setup: "",
      use: (db) => {
        return db.runInRolledBackTransaction(async (session) => {
          const failure = await session.runInSavepoint("select 1 +");
          return { error: failure, rows: await session.connection.unsafe("select 1 as id") };
        });
      },
    });

    // ASSERT
    expect(isPostgresError(error) && error.code).toBe("42601");
    expect([...rows]).toEqual([{ id: 1 }]);
  });
});
