import { normalizeIndent } from "@ts-safeql/shared";
import dedent from "dedent";
import path from "path";
import type { QuerySourceMapEntry } from "@ts-safeql/plugin-utils";
import {
  checkSqlRule,
  ruleTester,
  setupCheckSqlRuleTester,
} from "../src/rules/check-sql/check-sql.test-utils";
import { describe } from "vitest";

const { withConnection, connections } = setupCheckSqlRuleTester();

const callQueryPlugin = {
  package: path.resolve(__dirname, "../src/rules/ts-fixture/call-query-plugin.ts"),
  config: {},
};

const callQueryCustomMethodPlugin = {
  package: path.resolve(__dirname, "../src/rules/ts-fixture/call-query-custom-method-plugin.ts"),
  config: {},
};

const callTypeCheckPlugin = {
  package: path.resolve(__dirname, "../src/rules/ts-fixture/call-type-check-plugin.ts"),
  config: {},
};

const callTypeCheckNoColumnsPlugin = {
  package: path.resolve(__dirname, "../src/rules/ts-fixture/call-type-check-plugin.ts"),
  config: { text: "SELECT" },
};

const callLegacyTypeCheckPlugin = {
  package: path.resolve(__dirname, "../src/rules/ts-fixture/call-legacy-type-check-plugin.js"),
  config: {},
};

const callWithoutSourceMapsPlugin = {
  package: path.resolve(__dirname, "../src/rules/ts-fixture/call-without-source-maps-plugin.js"),
  config: {},
};

const callSkippedTypePlugin = {
  ...callQueryPlugin,
  config: { skipTypeAnnotations: true },
};

const callSkippedTypeCheckPlugin = {
  ...callTypeCheckPlugin,
  config: { skipTypeAnnotations: true },
};

describe("check-sql", () => {
  ruleTester.run("call expression plugin query", checkSqlRule, {
    valid: [
      {
        options: buildOptions({ enforceType: "suggest" }),
        code: normalizeIndent`
        declare const db: {
          run<T>(): Promise<T>;
        };

        db.run<{ one: number }>();
      `,
      },
      {
        name: "non-terminal methods are ignored even when query plugin is present",
        options: buildOptions(),
        code: normalizeIndent`
        declare const db: {
          run<T>(): Promise<T>;
          notATerminalMethod<T>(): Promise<T>;
        };

        db.notATerminalMethod();
      `,
      },
      {
        options: buildOptions(),
        code: normalizeIndent`
        declare const db: {
          prepare<T>(): { sql: string };
          run<T>(): Promise<T>;
          get<T>(): Promise<T>;
          getOrThrow<T>(): Promise<T>;
          iterate<T>(): AsyncIterable<T>;
        };

        db.prepare<{ one: number }>();
        db.run<{ one: number }>();
        db.get<{ one: number }>();
        db.getOrThrow<{ one: number }>();
        db.iterate<{ one: number }>();
      `,
      },
    ],
    invalid: [
      {
        options: buildOptions(),
        code: normalizeIndent`
        declare const db: {
          run<T>(): Promise<T>;
        };

        db.run();
      `,
        output: normalizeIndent`
        declare const db: {
          run<T>(): Promise<T>;
        };

        db.run<{ one: number }>();
      `,
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
      {
        options: buildOptions({ enforceType: "suggest" }),
        code: normalizeIndent`
        declare const db: {
          run<T>(): Promise<T>;
        };

        db.run();
      `,
        errors: [
          {
            messageId: "missingTypeAnnotations",
            suggestions: [
              {
                messageId: "missingTypeAnnotations",
                output: normalizeIndent`
                declare const db: {
                  run<T>(): Promise<T>;
                };

                db.run<{ one: number }>();
              `,
              },
            ],
          },
        ],
      },
      {
        options: buildOptions(),
        code: normalizeIndent`
        declare const db: {
          query: {
            run<T>(): Promise<T>;
          };
        };

        db.query.run();
      `,
        output: normalizeIndent`
        declare const db: {
          query: {
            run<T>(): Promise<T>;
          };
        };

        db.query.run<{ one: number }>();
      `,
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
      {
        options: buildOptions({ enforceType: "suggest" }),
        code: normalizeIndent`
        declare const db: {
          run<T>(): Promise<T>;
        };

        db.run<{ one: string }>();
      `,
        errors: [
          {
            messageId: "incorrectTypeAnnotations",
            suggestions: [
              {
                messageId: "replaceTypeAnnotation",
                output: normalizeIndent`
                declare const db: {
                  run<T>(): Promise<T>;
                };

                db.run<{ one: number }>();
              `,
              },
            ],
          },
        ],
      },
      {
        options: buildOptions(),
        code: normalizeIndent`
        declare const db: {
          get<T>(): Promise<T>;
          getOrThrow<T>(): Promise<T>;
        };

        db.get();
        db.getOrThrow();
      `,
        output: normalizeIndent`
        declare const db: {
          get<T>(): Promise<T>;
          getOrThrow<T>(): Promise<T>;
        };

        db.get<{ one: number }>();
        db.getOrThrow<{ one: number }>();
      `,
        errors: [{ messageId: "missingTypeAnnotations" }, { messageId: "missingTypeAnnotations" }],
      },
    ],
  });

  ruleTester.run("call expression plugin that fails", checkSqlRule, {
    valid: [],
    invalid: [
      {
        name: "should report the error at each query that failed",
        options: buildOptions({
          plugins: [{ ...callQueryPlugin, config: { error: "tsx is missing" } }],
        }),
        code: dedent`
          declare const db: { run<T>(): Promise<T> };

          db.run();
          db.run();
        `,
        errors: [
          { messageId: "error", data: { error: "tsx is missing" }, line: 3 },
          { messageId: "error", data: { error: "tsx is missing" }, line: 4 },
        ],
      },
    ],
  });

  ruleTester.run("call expression plugin with a custom method name", checkSqlRule, {
    valid: [
      {
        options: withConnection({
          ...connections.base,
          keepAlive: false,
          targets: [],
          plugins: [callQueryCustomMethodPlugin],
        }),
        code: normalizeIndent`
        declare const db: {
          runRawQuery<T>(): Promise<T>;
        };

        db.runRawQuery<{ one: number }>();
      `,
      },
    ],
    invalid: [
      {
        options: withConnection({
          ...connections.base,
          keepAlive: false,
          targets: [],
          plugins: [callQueryCustomMethodPlugin],
        }),
        code: normalizeIndent`
        declare const db: {
          runRawQuery<T>(): Promise<T>;
        };

        db.runRawQuery();
      `,
        output: normalizeIndent`
        declare const db: {
          runRawQuery<T>(): Promise<T>;
        };

        db.runRawQuery<{ one: number }>();
      `,
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
    ],
  });

  ruleTester.run("builder calls are not skipped by connection tag targets", checkSqlRule, {
    valid: [
      {
        options: withConnection({
          ...connections.base,
          keepAlive: false,
          targets: [{ tag: "sql" }],
          plugins: [callQueryPlugin],
        }),
        code: normalizeIndent`
        declare const db: {
          run<T>(): Promise<T>;
        };

        db.run<{ one: number }>();
      `,
      },
    ],
    invalid: [
      {
        options: withConnection({
          ...connections.base,
          keepAlive: false,
          targets: [{ tag: "sql" }],
          plugins: [callQueryPlugin],
        }),
        code: normalizeIndent`
        declare const db: {
          run<T>(): Promise<T>;
        };

        db.run();
      `,
        output: normalizeIndent`
        declare const db: {
          run<T>(): Promise<T>;
        };

        db.run<{ one: number }>();
      `,
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
    ],
  });

  ruleTester.run("call expression plugin with multiple type arguments", checkSqlRule, {
    valid: [],
    invalid: [
      {
        options: buildOptions(),
        code: normalizeIndent`
        declare const db: {
          run<A, B>(): Promise<A>;
        };

        db.run<{ one: number }, { two: number }>();
      `,
        errors: [{ messageId: "invalidTypeAnnotations" }],
      },
    ],
  });

  ruleTester.run("builder call resolved by several connections", checkSqlRule, {
    valid: [],
    invalid: [
      {
        name: "is reported once, by the first connection that resolves it",
        options: [
          {
            connections: [
              { ...connections.base, keepAlive: false, targets: [], plugins: [callQueryPlugin] },
              { ...connections.base, keepAlive: false, targets: [], plugins: [callQueryPlugin] },
            ],
          },
        ],
        code: normalizeIndent`
        declare const db: {
          run<T>(): Promise<T>;
        };

        db.run();
      `,
        output: normalizeIndent`
        declare const db: {
          run<T>(): Promise<T>;
        };

        db.run<{ one: number }>();
      `,
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
    ],
  });

  ruleTester.run("call expression plugin that checks types itself", checkSqlRule, {
    valid: [
      {
        name: "accepts the type the query returns",
        options: buildOptions({ plugins: [callTypeCheckPlugin] }),
        code: normalizeIndent`
        declare function sql<T>(strings: TemplateStringsArray): T;

        declare const db: {
          run(fragment: unknown): unknown;
        };

        db.run(sql<{ one: number }>\`1\`);
      `,
      },
    ],
    invalid: [
      {
        name: "sees that a declared field is optional",
        options: buildOptions({ plugins: [callTypeCheckPlugin] }),
        code: normalizeIndent`
        declare function sql<T>(strings: TemplateStringsArray): T;

        declare const db: {
          run(fragment: unknown): unknown;
        };

        db.run(sql<{ one?: number }>\`1\`);
      `,
        output: normalizeIndent`
        declare function sql<T>(strings: TemplateStringsArray): T;

        declare const db: {
          run(fragment: unknown): unknown;
        };

        db.run(sql<{ one: number }>\`1\`);
      `,
        errors: [{ messageId: "incorrectTypeAnnotations" }],
      },
      {
        name: "says when the query returns no columns",
        options: buildOptions({ plugins: [callTypeCheckNoColumnsPlugin] }),
        code: normalizeIndent`
        declare function sql<T>(strings: TemplateStringsArray): T;

        declare const db: {
          run(fragment: unknown): unknown;
        };

        db.run(sql<{ one: number }>\`1\`);
      `,
        output: normalizeIndent`
        declare function sql<T>(strings: TemplateStringsArray): T;

        declare const db: {
          run(fragment: unknown): unknown;
        };

        db.run(sql\`1\`);
      `,
        errors: [
          {
            messageId: "incorrectTypeAnnotations",
            data: { diff: "The query returns no columns, so it needs no type annotation." },
          },
        ],
      },
    ],
  });

  ruleTester.run("call whose type argument is not the row type", checkSqlRule, {
    valid: [
      {
        name: "should accept the call when the plugin skips the type annotation",
        options: buildOptions({ plugins: [callSkippedTypePlugin] }),
        code: dedent`
          declare const db: { run<Mode extends "first" | "all">(mode: Mode): unknown };

          db.run("all");
        `,
      },
      {
        name: "should accept the call when the plugin accepts its type",
        options: buildOptions({ plugins: [callTypeCheckPlugin] }),
        code: dedent`
          declare function sql<T>(strings: TemplateStringsArray): T;
          declare const db: { run<T>(fragment: T): T };

          db.run(sql<{ one: number }>\`1\`);
        `,
      },
    ],
    invalid: [
      {
        name: "should report invalid SQL when the plugin skips the type annotation",
        options: buildOptions({
          plugins: [
            {
              ...callQueryPlugin,
              config: { skipTypeAnnotations: true, text: "SELECT missing_column" },
            },
          ],
        }),
        code: dedent`
          declare const db: { run<Mode extends "first" | "all">(mode: Mode): unknown };

          db.run("all");
        `,
        errors: [
          {
            messageId: "invalidQuery",
            data: { error: 'column "missing_column" does not exist' },
          },
        ],
      },
      {
        name: "should report what the plugin finds",
        options: buildOptions({ plugins: [callTypeCheckPlugin] }),
        code: dedent`
          declare function sql<T>(strings: TemplateStringsArray): T;
          declare const db: { run<T>(fragment: T): T };

          db.run(sql<{ one: string }>\`1\`);
        `,
        output: dedent`
          declare function sql<T>(strings: TemplateStringsArray): T;
          declare const db: { run<T>(fragment: T): T };

          db.run(sql<{ one: number }>\`1\`);
        `,
        errors: [{ messageId: "incorrectTypeAnnotations" }],
      },
      {
        name: "should report what the plugin finds when it also skips the type annotation",
        options: buildOptions({ plugins: [callSkippedTypeCheckPlugin] }),
        code: dedent`
          declare function sql<T>(strings: TemplateStringsArray): T;
          declare const db: { run<T>(fragment: T): T };

          db.run(sql<{ one: string }>\`1\`);
        `,
        output: dedent`
          declare function sql<T>(strings: TemplateStringsArray): T;
          declare const db: { run<T>(fragment: T): T };

          db.run(sql<{ one: number }>\`1\`);
        `,
        errors: [{ messageId: "incorrectTypeAnnotations" }],
      },
    ],
  });

  ruleTester.run("call whose SQL is not in the file", checkSqlRule, {
    valid: [
      {
        name: "should accept a plugin that returns no source maps",
        options: buildOptions({ plugins: [callWithoutSourceMapsPlugin] }),
        code: dedent`
          declare const db: { run<T>(): Promise<T> };

          db.run<{ one: number }>();
        `,
      },
    ],
    invalid: [
      {
        name: "should report the call when it ends the file",
        options: buildUnmappedOptions({ text: "SELECT id FROM member WHERE team = 1" }),
        code: dedent`
          declare const db: { run(table: string): unknown };

          db.run("member")
        `,
        errors: [{ messageId: "invalidQuery", line: 3, column: 1, endLine: 3, endColumn: 17 }],
      },
      {
        name: "should report each call, and not the code after it",
        options: buildUnmappedOptions({ text: "SELECT id FROM member WHERE team = 1" }),
        code: dedent`
          declare const db: { run(table: string): unknown };

          db.run("member");
          db.run(
            "member",
          );

          export const pageSize = 100;
          export const defaultSorting = "name";
        `,
        errors: [
          { messageId: "invalidQuery", line: 3, column: 1, endLine: 3, endColumn: 17 },
          { messageId: "invalidQuery", line: 4, column: 1, endLine: 6, endColumn: 2 },
        ],
      },
      {
        name: "should report the call when the SQL ends too early",
        options: buildUnmappedOptions({ text: "SELECT id FROM" }),
        code: dedent`
          declare const db: { run(table: string): unknown };

          db.run("member");
        `,
        errors: [{ messageId: "invalidQuery", line: 3, column: 1, endLine: 3, endColumn: 17 }],
      },
      {
        name: "should not report a part of a word in the call",
        options: buildUnmappedOptions({ text: "SELECT id FROM member WHERE rate = 1" }),
        code: dedent`
          declare const db: { iterate(table: string): unknown };

          db.iterate("member");
        `,
        errors: [{ messageId: "invalidQuery", line: 3, column: 1, endLine: 3, endColumn: 21 }],
      },
    ],
  });

  ruleTester.run("call with a source map for a part of its SQL", checkSqlRule, {
    valid: [],
    invalid: [
      {
        name: "should report the mapped part when the error is in it",
        options: buildUnmappedOptions({
          text: "SELECT id FROM teams WHERE id = 1",
          sourcemaps: [
            {
              generated: { start: 15, end: 20, text: "teams" },
              original: { start: 7, end: 14, text: '"teams"' },
            },
          ],
        }),
        code: dedent`
          declare const db: { run(table: string): unknown };

          db.run("teams");
        `,
        errors: [{ messageId: "invalidQuery", line: 3, column: 9, endLine: 3, endColumn: 14 }],
      },
      {
        name: "should report the call when the error is before the mapped part",
        options: buildUnmappedOptions({
          text: "SELECT id = 'a'::text FROM member",
          sourcemaps: [
            {
              generated: { start: 27, end: 33, text: "member" },
              original: { start: 7, end: 15, text: '"member"' },
            },
          ],
        }),
        code: dedent`
          declare const db: { run(table: string): unknown };

          db.run("member");
        `,
        errors: [{ messageId: "invalidQuery", line: 3, column: 1, endLine: 3, endColumn: 17 }],
      },
      {
        name: "should report the call when the error is after the mapped part",
        options: buildUnmappedOptions({
          text: "SELECT id FROM member WHERE id = 'a'::text",
          sourcemaps: [
            {
              generated: { start: 15, end: 21, text: "member" },
              original: { start: 7, end: 15, text: '"member"' },
            },
          ],
        }),
        code: dedent`
          declare const db: { run(table: string): unknown };

          db.run("member");
        `,
        errors: [{ messageId: "invalidQuery", line: 3, column: 1, endLine: 3, endColumn: 17 }],
      },
    ],
  });

  ruleTester.run("call expression plugin written for the removed result kind", checkSqlRule, {
    valid: [],
    invalid: [
      {
        name: "reports the removed result kind instead of ignoring it",
        options: buildOptions({ plugins: [callLegacyTypeCheckPlugin] }),
        code: normalizeIndent`
        declare function sql<T>(strings: TemplateStringsArray): T;

        declare const db: {
          run(fragment: unknown): unknown;
        };

        db.run(sql<{ one: string }>\`1\`);
      `,
        errors: [
          {
            messageId: "error",
            data: {
              error: `A plugin returned a type check result SafeQL does not support. Annotation checks now return { kind: "type-annotation" } with both types, in place of "incorrect-type-annotation".`,
            },
          },
        ],
      },
    ],
  });

  ruleTester.run("builder terminal without a type parameter", checkSqlRule, {
    valid: [
      {
        name: "infers its row type from the builder and needs no annotation",
        options: buildOptions(),
        code: normalizeIndent`
        declare const db: {
          run(): Promise<unknown>;
        };

        db.run();
      `,
      },
    ],
    invalid: [],
  });
});

function buildOptions(overrides?: Partial<Parameters<typeof withConnection>[0]>) {
  return withConnection({
    ...connections.base,
    keepAlive: false,
    targets: [],
    plugins: [callQueryPlugin],
    ...overrides,
  });
}

interface UnmappedQuery {
  readonly text: string;
  readonly sourcemaps?: readonly QuerySourceMapEntry[];
}

function buildUnmappedOptions(query: UnmappedQuery) {
  const config = { ...query, skipTypeAnnotations: true };
  return buildOptions({ plugins: [{ ...callQueryPlugin, config }] });
}
