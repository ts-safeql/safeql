# @ts-safeql/plugin-slonik

A SafeQL plugin for [Slonik](https://github.com/gajus/slonik). It checks Slonik queries, understands its `sql` helpers and fragments, and checks `sql.type(...)` Zod schemas against the query's result.

## Install

```sh
npm install --save-dev @ts-safeql/plugin-slonik
```

## Usage

```js
// eslint.config.js
import safeql from "@ts-safeql/eslint-plugin/config";
import slonik from "@ts-safeql/plugin-slonik";
import tseslint from "typescript-eslint";

export default tseslint.config(
  safeql.configs.connections({
    databaseUrl: "postgres://user:pass@localhost:5432/db",
    plugins: [slonik()],
  }),
);
```

```ts
import { sql } from "slonik";
import { z } from "zod";

const query = sql.type(z.object({ id: z.number() }))`SELECT id FROM users`;
```

A schema that does not match is reported with a suggestion. Set `enforceType: "fix"` in the connection config to let `eslint --fix` rewrite it.

Read the docs at https://safeql.dev/compatibility/slonik.html.
