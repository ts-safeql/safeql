import { PGlite } from "@electric-sql/pglite";
import { setTimeout } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import plugin from "../src";

describe("the PGlite database", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("should keep its tables when its client reconnects", async () => {
    // ARRANGE
    vi.stubEnv("PGMAX_LIFETIME", "0.1");
    const { sql } = await openDatabase();
    await sql.unsafe("CREATE TABLE member (id int)");

    // ACT
    await setTimeout(300);
    const members = await sql.unsafe("SELECT id FROM member");
    await sql.end();

    // ASSERT
    expect([...members]).toEqual([]);
  });

  it("should open when the environment asks for SSL", async () => {
    // ARRANGE
    vi.stubEnv("PGSSL", "require");
    const { sql } = await openDatabase();

    // ACT
    const rows = await sql.unsafe("SELECT 1 AS id").finally(() => sql.end());

    // ASSERT
    expect([...rows]).toEqual([{ id: 1 }]);
  });

  it("should close when its client ends", async () => {
    // ARRANGE
    const { sql, database } = await openDatabase();
    await sql.unsafe("SELECT 1");

    // ACT
    await sql.end();

    // ASSERT
    expect(database.closed).toBe(true);
  });

  it("should let its client end twice", async () => {
    // ARRANGE
    const { sql, database } = await openDatabase();

    // ACT
    await Promise.all([sql.end(), sql.end()]);

    // ASSERT
    expect(database.closed).toBe(true);
  });

  it("should close when its client ends before the first query", async () => {
    // ARRANGE
    const { sql, database } = await openDatabase();

    // ACT
    await sql.end();

    // ASSERT
    expect(database.closed).toBe(true);
  });

  async function openDatabase() {
    const create = vi.spyOn(PGlite, "create");
    const { createShadowDatabase } = plugin.factory({});

    if (createShadowDatabase === undefined) {
      throw new Error("The plugin has no createShadowDatabase hook.");
    }

    const sql = await createShadowDatabase({ projectDir: import.meta.dirname });
    const database = await create.mock.results[0].value;
    return { sql, database };
  }
});
