# @ts-safeql/plugin-pglite

A SafeQL plugin that checks your queries without a PostgreSQL server. SafeQL applies your migrations to [PGlite](https://pglite.dev), which is PostgreSQL running inside Node.js, and checks your queries against it.

## Install

```sh
npm install --save-dev @ts-safeql/plugin-pglite @electric-sql/pglite
```

## Usage

```js
// eslint.config.js
import safeql from "@ts-safeql/eslint-plugin/config";
import pglite from "@ts-safeql/plugin-pglite";
import { defineConfig } from "eslint/config";

export default defineConfig(
  // ...
  safeql.configs.connections({
    migrationsDir: "./migrations",
    plugins: [pglite()],
    targets: [{ tag: "sql" }],
  }),
);
```

Keep all your SafeQL packages on the same version, 6.2 or later.

Read the docs at https://safeql.dev/plugins/pglite.html.
