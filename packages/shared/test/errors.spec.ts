import { describe, expect, it } from "vitest";
import {
  buildDatabaseInitializationFatalError,
  buildInternalFatalError,
  buildMigrationFatalError,
  buildMigrationsPathFatalError,
  buildPluginFatalError,
} from "../src/index";

describe("fatal errors", () => {
  it("should name the file of a failed migration", () => {
    // ARRANGE
    const file = "/project/migrations/002_add_member.sql";

    // ACT
    const fatal = buildMigrationFatalError({ file, error: 'syntax error at or near "tabel"' });

    // ASSERT
    expect(fatal).toEqual({
      kind: "invalid-migration",
      file,
      message: `Failed to run migration "002_add_member.sql" (syntax error at or near "tabel")`,
    });
  });

  it("should name the directory of an unreadable migrations directory", () => {
    // ARRANGE
    const migrationsPath = "/project/migrations";

    // ACT
    const fatal = buildMigrationsPathFatalError({
      migrationsPath,
      error: "ENOENT: no such file or directory",
    });

    // ASSERT
    expect(fatal).toEqual({
      kind: "invalid-migrations-path",
      message: `Failed to read migrations directory "/project/migrations" (ENOENT: no such file or directory)`,
    });
  });

  it("should name what failed when the shadow database cannot be created", () => {
    // ARRANGE
    const causes = [new Error("permission denied to create database"), "no reason given"];

    // ACT
    const fatals = causes.map(buildDatabaseInitializationFatalError);

    // ASSERT
    expect(fatals).toEqual([
      {
        kind: "database-initialization",
        message: "Database initialization failed (permission denied to create database)",
      },
      {
        kind: "database-initialization",
        message: "Database initialization failed (Unknown error)",
      },
    ]);
  });

  it("should prefix a plugin failure with the plugin name", () => {
    // ARRANGE
    const cause = new Error("invalid credentials");

    // ACT
    const fatal = buildPluginFatalError({ plugin: "safeql-plugin-aws-iam", error: cause });

    // ASSERT
    expect(fatal).toEqual({
      kind: "plugin",
      plugin: "safeql-plugin-aws-iam",
      message: "[safeql-plugin-aws-iam] invalid credentials",
    });
  });

  it("should call anything else an internal error, also when no Error was thrown", () => {
    // ARRANGE
    const causes = [new Error("worker stopped"), "worker stopped"];

    // ACT
    const fatals = causes.map(buildInternalFatalError);

    // ASSERT
    expect(fatals).toEqual([
      { kind: "internal", message: "Internal error: worker stopped" },
      { kind: "internal", message: "Internal error: Unknown (worker stopped)" },
    ]);
  });

  it("should list every cause of an error that groups several", () => {
    // ARRANGE
    const cause = new AggregateError([new Error("::1 refused"), "127.0.0.1 refused"]);

    // ACT
    const fatal = buildDatabaseInitializationFatalError(cause);

    // ASSERT
    expect(fatal.message).toBe("Database initialization failed (::1 refused, 127.0.0.1 refused)");
  });
});
