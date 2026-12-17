# @ts-safeql/eslint-plugin

An ESLint rule that checks the SQL in your TypeScript code against a real PostgreSQL database. It reports invalid queries and writes the result type of each query for you.

## Install

```sh
npm install --save-dev @ts-safeql/eslint-plugin
```

SafeQL needs Node.js 22.12 or later and ESLint with [typescript-eslint](https://typescript-eslint.io/getting-started) set up.

## Usage

```js
// eslint.config.js
import safeql from "@ts-safeql/eslint-plugin/config";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig(
  {
    files: ["**/*.ts"],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        projectService: true,
      },
    },
  },
  safeql.configs.connections({
    databaseUrl: "postgres://postgres:postgres@localhost:5432/my_database",
    targets: [{ tag: "sql", transform: "{type}[]" }],
  }),
);
```

```ts
const users = await sql<{ id: number; name: string }[]>`SELECT id, name FROM users`;
```

`transform` says that the tag returns an array of rows. A query with no type, or the wrong one, is reported, and `eslint --fix` writes the right type. In v6 the rule infers types on its own and replaces `@ts-safeql/generate`.

Read the docs at https://safeql.dev/guide/getting-started.html, and https://safeql.dev/guide/migrating-to-v6.html when upgrading from v5.
