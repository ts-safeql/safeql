// @ts-check

import eslint from "@eslint/js";
import { defineConfig } from "eslint/config";
import nodePlugin from "eslint-plugin-n";
import tseslint from "typescript-eslint";

const tests = [
  "**/*.spec.ts",
  "**/*.test-utils.ts",
  "**/*test-driver.ts",
  "packages/test-utils/**",
];

export default defineConfig(
  {
    name: "safeql/generated",
    ignores: ["packages/parser/src/generated/**"],
  },
  {
    name: "safeql/projects-tests-create",
    ignores: ["packages/plugins/typeorm/test/.project-*/**"],
  },
  {
    name: "safeql/recommended",
    files: ["packages/**/*.ts"],
    extends: [eslint.configs.recommended, tseslint.configs.recommended],
  },
  {
    name: "safeql/engine-core-does-no-io",
    files: ["packages/engine/src/{core,render}/**/*.ts"],
    ignores: [...tests, "packages/engine/src/core/testing/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "^(?!@pgsql/types$)[^.]",
              message:
                "The engine core computes types from the facts it is given; I/O belongs to the host.",
            },
          ],
        },
      ],
    },
  },
  {
    name: "safeql/typescript-loads-on-first-use",
    files: ["packages/**/src/**/*.ts"],
    ignores: tests,
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          paths: [
            "typescript",
            "@typescript-eslint/parser",
            "@typescript-eslint/typescript-estree",
          ].map((name) => ({
            name,
            allowTypeImports: true,
            message:
              "SafeQL must load without typescript installed. Use `typescript` from @ts-safeql/plugin-utils.",
          })),
        },
      ],
    },
  },
  {
    name: "safeql/runs-on-every-supported-node",
    files: ["packages/**/src/**/*.ts"],
    ignores: [...tests, "packages/conformance/**", "packages/**/src/**/testing/**"],
    plugins: { n: nodePlugin },
    settings: { n: { version: ">=22.12.0" } },
    rules: {
      "n/no-unsupported-features/es-builtins": "error",
      "n/no-unsupported-features/es-syntax": "error",
      "n/no-unsupported-features/node-builtins": "error",
    },
  },
);
