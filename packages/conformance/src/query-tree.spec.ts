import postgres from "postgres";
import { expect, it, vi } from "vitest";
import { type Sql, ThrowawayDatabaseHandle } from "./db.ts";
import { QueryTreeReader } from "./query-tree.ts";

it("should release its connection when resetting the settings fails", async () => {
  // ARRANGE
  const release = vi.fn();

  const connection = {
    release,
    unsafe: (text: string) => ({
      simple: async () => {
        if (text.startsWith("reset")) {
          throw new Error("connection lost");
        }
      },
    }),
  };

  const sql: Sql = postgres();
  Object.assign(sql, { reserve: async () => connection });

  const db = new ThrowawayDatabaseHandle({
    url: new URL("postgres://localhost"),
    sql,
    listeners: new Set(),
  });

  // ACT
  const trees = new QueryTreeReader(db).loadQueryTrees([]);

  // ASSERT
  await expect(trees).rejects.toThrow("connection lost");
  expect(release).toHaveBeenCalledOnce();
});
