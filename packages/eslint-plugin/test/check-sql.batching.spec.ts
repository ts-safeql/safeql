import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  checkSqlRule,
  ruleTester,
  setupCheckSqlRuleTester,
} from "../src/rules/check-sql/check-sql.test-utils";

const { databaseUrl, withConnection } = setupCheckSqlRuleTester();

describe("when a file has three queries", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "safeql-batching-"));
  const openedLog = path.join(tempDir, "opened.log");
  const pluginPath = path.join(tempDir, "logged-connection-plugin.ts");

  fs.writeFileSync(
    pluginPath,
    String.raw`
import fs from "node:fs";
import postgres from "postgres";

export default {
  factory(config: { databaseUrl: string; openedLog: string }) {
    return {
      name: "safeql-batching-logged-connection",
      createConnection: {
        cacheKey: "safeql-batching-logged-connection",
        async handler() {
          fs.appendFileSync(config.openedLog, "opened\n");
          return postgres(config.databaseUrl);
        },
      },
    };
  },
};
`,
  );

  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const connection = {
    keepAlive: false,
    targets: [{ tag: "sql" }],
    plugins: [{ package: pluginPath, config: { databaseUrl, openedLog } }],
  };

  ruleTester.run("a file with three queries", checkSqlRule, {
    valid: [
      {
        name: "three annotated queries",
        options: withConnection(connection),
        code: `
          sql<{ id: number }>\`SELECT id FROM member\`;
          sql<{ name: string }>\`SELECT name FROM team\`;
          sql<{ one: number }>\`SELECT 1 AS one\`;
        `,
      },
    ],
    invalid: [],
  });

  it("should open one connection for the whole file", () => {
    // ARRANGE
    const expected = ["opened"];

    // ACT
    const opened = fs.readFileSync(openedLog, "utf8").split("\n").filter(Boolean);

    // ASSERT
    expect(opened).toEqual(expected);
  });
});

describe("when one query in a file is too deep to analyze", () => {
  const connection = { targets: [{ tag: "sql" }], databaseUrl };
  const sum = Array.from({ length: 5000 }, () => "1").join(" + ");

  ruleTester.run("a file with a too deep query", checkSqlRule, {
    valid: [],
    invalid: [
      {
        name: "should report it on its own node and still check the other query",
        options: withConnection(connection),
        code: `
          sql\`SELECT ${sum} AS total\`;
          sql\`SELECT idd FROM member\`;
        `,
        errors: [
          {
            messageId: "error",
            data: { error: "This query is nested too deeply for SafeQL to analyze" },
            line: 2,
          },
          {
            messageId: "invalidQuery",
            data: {
              error: `column "idd" does not exist\nHint: Perhaps you meant to reference the column "member.id".`,
            },
            line: 3,
          },
        ],
      },
    ],
  });
});

describe("when one query in a file has a result type too deep to check", () => {
  const connection = { targets: [{ tag: "sql" }], databaseUrl };

  const nested = Array.from({ length: 1200 }).reduce<string>(
    (inner) => `json_build_object('a', ${inner})`,
    "1",
  );

  ruleTester.run("a file with a too deep result type", checkSqlRule, {
    valid: [],
    invalid: [
      {
        name: "should report it on its own node and still check the other query",
        options: withConnection(connection),
        code: `
          sql\`SELECT ${nested} AS deep\`;
          sql\`SELECT idd FROM member\`;
        `,
        errors: [
          {
            messageId: "error",
            data: {
              error: `This query's result type is nested too deeply for SafeQL to check (more than 256 levels)`,
            },
            line: 2,
          },
          {
            messageId: "invalidQuery",
            data: {
              error: `column "idd" does not exist\nHint: Perhaps you meant to reference the column "member.id".`,
            },
            line: 3,
          },
        ],
      },
    ],
  });
});
