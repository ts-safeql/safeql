# @ts-safeql/plugin-postgres-js

A SafeQL plugin for [Postgres.js](https://github.com/porsager/postgres). It checks `sql` queries, including the helpers Postgres.js offers, such as `sql(object)` in an `INSERT`.

## Install

```sh
npm install --save-dev @ts-safeql/plugin-postgres-js
```

## Usage

```js
// eslint.config.js
import safeql from "@ts-safeql/eslint-plugin/config";
import postgresjs from "@ts-safeql/plugin-postgres-js";
import { defineConfig } from "eslint/config";

export default defineConfig(
  // ...your typescript-eslint config, with `projectService: true`
  safeql.configs.connections({
    databaseUrl: "postgres://user:pass@localhost:5432/db",
    plugins: [postgresjs()],
  }),
);
```

```ts
import postgres from "postgres";

const sql = postgres();
const users = await sql<{ id: number }[]>`SELECT id FROM users`;
```

Read the docs at https://safeql.dev/compatibility/postgres.js.html.
