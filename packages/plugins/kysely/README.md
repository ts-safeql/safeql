# @ts-safeql/plugin-kysely

A SafeQL plugin for [Kysely](https://kysely.dev). It checks Kysely's raw `sql` queries against your database, and can build the database from your Kysely migrations.

## Install

```sh
npm install --save-dev @ts-safeql/plugin-kysely
```

## Usage

```js
// eslint.config.js
import safeql from "@ts-safeql/eslint-plugin/config";
import kysely from "@ts-safeql/plugin-kysely";
import { defineConfig } from "eslint/config";

export default defineConfig(
  // ...your typescript-eslint config, with `projectService: true`
  safeql.configs.connections({
    databaseUrl: "postgres://user:pass@localhost:5432/db",
    plugins: [kysely()],
  }),
);
```

```ts
import { sql } from "kysely";

const rows = await sql<{ id: number; name: string }>`SELECT id, name FROM person`.execute(db);
```

`kysely({ builder: true })` also checks raw `sql` pieces inside builder chains, such as ``.where(sql`...`)``.

Read the docs at https://safeql.dev/compatibility/kysely.html.
