import { describe, it, expect } from "vitest";
import { buildShadowDatabaseName } from "../utils/connections";
import { buildShadowDatabaseUrl } from "../utils/shadow-database";

describe("connection descriptor", () => {
  it("should build the migrations database url with an encoded password", () => {
    // ARRANGE
    const connectionUrl = "postgres://u:p%40ss%3A%2F@localhost:5432/db";
    const databaseName = "safeql_migrations";

    // ACT
    const databaseUrl = buildShadowDatabaseUrl(connectionUrl, databaseName);

    // ASSERT
    expect(databaseUrl).toBe("postgres://u:p%40ss%3A%2F@localhost:5432/safeql_migrations");
    expect(decodeURIComponent(new URL(databaseUrl).password)).toBe("p@ss:/");
  });
});

describe("shadow database name", () => {
  const posix = { migrationsDir: "./migrations", platform: "linux" } as const;
  const windows = { migrationsDir: "./migrations", platform: "win32" } as const;

  it("should keep only characters PostgreSQL allows in an unquoted name", () => {
    // ARRANGE
    const projectDir = "/tmp/My App[1]";

    // ACT
    const name = buildShadowDatabaseName({ ...posix, projectDir });

    // ASSERT
    expect(name).toMatch(/^safeql_my_app_1__[0-9a-f]{8}$/);
  });

  it("should name projects that share a basename differently", () => {
    // ARRANGE
    const [one, two] = ["/tmp/one/app", "/tmp/two/app"];

    // ACT
    const first = buildShadowDatabaseName({ ...posix, projectDir: one });
    const second = buildShadowDatabaseName({ ...posix, projectDir: two });

    // ASSERT
    expect(first).not.toBe(second);
  });

  it("should stay within PostgreSQL's 63-byte name limit", () => {
    // ARRANGE
    const projectDir = `/tmp/${"a".repeat(80)}`;

    // ACT
    const name = buildShadowDatabaseName({ ...posix, projectDir });

    // ASSERT
    expect(name.length).toBe(63);
  });

  it("should name a Windows project by its folder whichever separator it uses", () => {
    // ARRANGE
    const [backslashed, slashed] = ["C:\\Users\\me\\app", "C:/Users/me/app"];

    // ACT
    const first = buildShadowDatabaseName({ ...windows, projectDir: backslashed });
    const second = buildShadowDatabaseName({ ...windows, projectDir: slashed });

    // ASSERT
    expect(first).toMatch(/^safeql_app_[0-9a-f]{8}$/);
    expect(first).toBe(second);
  });

  it("should keep a backslash in a POSIX path significant", () => {
    // ARRANGE
    const [backslashed, slashed] = ["/tmp/foo\\bar/app", "/tmp/foo/bar/app"];

    // ACT
    const first = buildShadowDatabaseName({ ...posix, projectDir: backslashed });
    const second = buildShadowDatabaseName({ ...posix, projectDir: slashed });

    // ASSERT
    expect(first).not.toBe(second);
  });
});
