// @ts-check

import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    files: ["packages/**/*.ts"],
    ignores: ["**/*.test.ts"],
    extends: [eslint.configs.recommended, tseslint.configs.recommended],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        projectService: true,
      },
    },
    rules: {
      "@typescript-eslint/no-non-null-assertion": "off",
    },
  },
  {
    name: "safeql/engine-core-does-no-io",
    files: ["packages/engine/src/{core,render}/**/*.ts"],
    ignores: ["**/*.spec.ts", "packages/engine/src/core/testing/**"],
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
);
