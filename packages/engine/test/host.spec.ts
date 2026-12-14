import postgres from "postgres";
import { describe, expect, it } from "vitest";
import { connectDatabaseHost, PostgresDatabaseHost } from "../src/index";
import { useBenchDatabase } from "../src/host/testing/harness";

const database = useBenchDatabase();

describe("snapshot", () => {
  it("should reuse the loaded snapshot until the catalog changes", async () => {
    // ARRANGE
    await database().sql.unsafe("CREATE TABLE snapshot_profile (id int)");
    const host = connectDatabaseHost({ databaseUrl: database().databaseUrl, checkUnions: false });
    const before = await host.getSnapshot();

    // ACT
    const cached = await host.getSnapshot();
    await database().sql.unsafe("ALTER TABLE snapshot_profile ADD COLUMN bio text");
    const reloaded = await host.getSnapshot();
    await host.close();

    // ASSERT
    expect(cached).toBe(before);
    expect(reloaded.fingerprint).not.toBe(before.fingerprint);
  });
});

describe("PostgresDatabaseHost", () => {
  it("should refuse a connection that prepares statements", async () => {
    // ARRANGE
    const sql = postgres(database().databaseUrl);

    // ACT
    const create = () => new PostgresDatabaseHost({ key: "prepared", sql, checkUnions: false });

    // ASSERT
    expect(create).toThrow(/prepare: false/);
    await sql.end();
  });
});
