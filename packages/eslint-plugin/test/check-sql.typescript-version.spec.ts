import { Linter, type FlatConfig } from "@typescript-eslint/utils/ts-eslint";
import parser, { type ParserOptions } from "@typescript-eslint/parser";
import path from "node:path";
import { describe, expect, inject, it } from "vitest";
import { rules } from "../src/index";

describe("a parser that loads another TypeScript version", () => {
  it("should stop and name the version SafeQL loads", () => {
    // ARRANGE
    const linter = new Linter({ configType: "flat", cwd: fixtureDir });
    const code = "declare const id: number; sql`SELECT ${id}::int AS id`;";

    // ACT
    const checkFile = () => linter.verify(code, buildConfig(otherVersionParser), "file.ts");

    // ASSERT
    expect(checkFile).toThrow(
      /: SafeQL loads TypeScript \d+\.\d+\.\d+, but the ESLint parser loads a different version\. Install a single version\. "npm ls typescript" lists the installed ones\./,
    );
  });

  it("should check queries when both load the same version", () => {
    // ARRANGE
    const linter = new Linter({ configType: "flat", cwd: fixtureDir });
    const code = "declare const id: number; sql`SELECT ${id}::int AS id`;";

    // ACT
    const reported = linter.verify(code, buildConfig(parser), "file.ts");
    const fixes = reported.map(({ fix }) => fix?.text);

    // ASSERT
    expect(fixes).toEqual(["<{ id: number }>"]);
  });
});

const fixtureDir = path.join(import.meta.dirname, "../src/rules/ts-fixture");

const otherVersionParser = {
  ...parser,
  parseForESLint(code: string, options?: ParserOptions) {
    const result = parser.parseForESLint(code, options);
    const { program } = result.services;

    if (program === null) {
      return result;
    }

    const checker = program.getTypeChecker();

    const renumbered = {
      ...checker,
      getStringType: () => ({ ...checker.getStringType(), flags: 0 }),
    };

    return {
      ...result,
      services: {
        ...result.services,
        program: { ...program, getTypeChecker: () => renumbered },
      },
    };
  },
};

function buildConfig(languageParser: object): FlatConfig.Config {
  const connections = { databaseUrl: inject("checkSqlDatabaseUrl"), targets: [{ tag: "sql" }] };

  return {
    files: ["**/*.ts"],
    languageOptions: {
      parser: languageParser as FlatConfig.Parser,
      parserOptions: {
        project: "./tsconfig.json",
        tsconfigRootDir: fixtureDir,
        disallowAutomaticSingleRunInference: true,
      },
    },
    plugins: { safeql: { rules } },
    rules: { "safeql/check-sql": ["error", { connections }] },
  };
}
