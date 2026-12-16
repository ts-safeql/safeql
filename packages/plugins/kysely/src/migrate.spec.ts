import { describe, expect, it } from "vitest";
import { loadKyselyMigration } from "./migrate";

describe("loadKyselyMigration", () => {
  class Migrator {}
  class LegacyMigrator {}

  it("should load the migrator from kysely/migration (Kysely 0.29+)", async () => {
    // ARRANGE
    const modules: Record<string, unknown> = {
      "kysely/migration": { Migrator },
      kysely: { Migrator: LegacyMigrator },
    };

    // ACT
    const { Migrator: loaded } = await loadKyselyMigration(async (specifier) => modules[specifier]);

    // ASSERT
    expect(loaded).toBe(Migrator);
  });

  it("should load the root export's migrator without kysely/migration (Kysely 0.27)", async () => {
    // ARRANGE
    const load = async (specifier: string) => {
      if (specifier === "kysely/migration") {
        throw new Error("Cannot find module");
      }

      return { Migrator: LegacyMigrator };
    };

    // ACT
    const { Migrator: loaded } = await loadKyselyMigration(load);

    // ASSERT
    expect(loaded).toBe(LegacyMigrator);
  });
});
