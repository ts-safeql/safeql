# @ts-safeql/plugin-typeorm

A SafeQL plugin for [TypeORM](https://typeorm.io). It checks the raw SQL you run with `query()` and the `sql` tag against your database, and can build the database from your TypeORM migrations.

## Install

```sh
npm install --save-dev @ts-safeql/plugin-typeorm
```

## Usage

```js
// eslint.config.js
import safeql from "@ts-safeql/eslint-plugin/config";
import typeorm from "@ts-safeql/plugin-typeorm";
import { defineConfig } from "eslint/config";

export default defineConfig(
  // ...your typescript-eslint config, with `projectService: true`
  safeql.configs.connections({
    databaseUrl: "postgres://postgres:postgres@localhost:5432/my_database",
    plugins: [typeorm()],
  }),
);
```

```ts
const members = await dataSource.query<{ id: number; first_name: string }[]>(
  "SELECT id, first_name FROM member WHERE id = $1",
  [id],
);
```
