# @ts-safeql/plugin-typeorm

A SafeQL plugin for [TypeORM](https://typeorm.io). It checks the raw SQL you run with `query()` and the `sql` tag, and the chains you write with `createQueryBuilder`, against your database. It can also build the database from your TypeORM migrations.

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
    databaseUrl: "postgres://user:pass@localhost:5432/db",
    plugins: [typeorm()],
  }),
);
```

```ts
const members = await dataSource.query<{ id: number; name: string }[]>(
  "SELECT id, name FROM member WHERE id = $1",
  [id],
);
```

To check the query builder too, install `tsx` and name the file that exports your `DataSource`:

```js
typeorm({ dataSource: "src/data-source.ts" });
```

```ts
members.createQueryBuilder("m").where("m.age > 18").getMany();
// column m.age does not exist
```

Keep all your SafeQL packages on the same version, 6.2 or later.

Read the docs at https://safeql.dev/compatibility/typeorm.html.
