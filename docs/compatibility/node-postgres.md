---
layout: doc
---

# SafeQL :sparkles: node-postgres

SafeQL is compatible with [node-postgres](https://node-postgres.com/) which is the most popular postgres library in the ecosystem!

::: info PLEASE NOTE
node-postgres doesn't come with a built-in SQL template tag (` sql`` `).

Thus, you'll need to install [@ts-safeql/sql-tag](/libraries/sql-tag/introduction.html) in order to use SafeQL with node-postgres.

---

If you prefer using a different SQL template tag library, that's fine too!
see [sql-template-strings](https://www.npmjs.com/package/sql-template-strings) and [sql-template-tag](https://www.npmjs.com/package/sql-template-tag)
:::

::: tabs key:eslintrc
== Flat Config

```js
// eslint.config.js

import safeql from "@ts-safeql/eslint-plugin/config";
import { defineConfig } from "eslint/config";

export default defineConfig(
  // ...
  safeql.configs.connections({
    // ... (read more about configuration in the API docs)
    targets: [
      // this will lint syntax that matches "client.query(sql`...`)"
      { wrapper: "client.query" },
    ],
  })
);
```

== Legacy Config

1. Add `@ts-safeql/eslint-plugin` to your ESLint plugins:

```json
// .eslintrc.json

{
  "plugins": [..., "@ts-safeql/eslint-plugin"], // [!code highlight]
  // ...
}
```

2. Add `@ts-safeql/check-sql` to your rules and set the `connections` option:

```json
// .eslintrc.json

{
  // ...
  "rules": {
    // ...
    "@ts-safeql/check-sql": [
      "error",
      {
        "connections": [
          {
            // ... (read more about configuration in the API docs)
            "targets": [
              // this will lint syntax that matches "client.query(sql`...`)"
              { "wrapper": "client.query" }
            ]
          }
        ]
      }
    ]
  }
}
```

Once you've set up your configuration, you can start linting your queries:

```typescript
import { Client } from "pg";

const client = new Client();

// Before
const query = client.query("SELECT idd FROM users");
                                   ~~~ Error: column "idd" does not exist // [!code error]

// After bug fix
const query = client.query("SELECT id FROM users");
              ~~~~~~~~~~~~ Error: Query is missing type annotation  // [!code error]

// After: ✅
const query = client.query(sql`SELECT id FROM users`);
```

## Types node-postgres parses

SafeQL types `point`, `circle` and `interval` as `string`. `node-postgres` parses them into objects, so set their types in [`overrides.types`](/api/#connections-overrides-types-optional) if you select them. Arrays differ too: `node-postgres` returns an array of an enum as text, such as `"{sad,happy}"`, and `numeric[]` as numbers. It also returns `citext[]`, `name[]`, `xml[]`, `daterange[]` and other less common arrays as text. The key of an array type is its name after an underscore, such as `_citext`:

```json
{
  "connections": {
    // ...
    "overrides": {
      "types": {
        "point": "{ x: number; y: number }",
        "circle": "{ x: number; y: number; radius: number }",
        "interval": "IPostgresInterval",
        "enum[]": "string",
        "_citext": { "parameter": "string[]", "return": "string" },
        "_numeric": "number[]"
      }
    }
  }
}
```

`IPostgresInterval` comes from the [`postgres-interval`](https://github.com/bendrucker/postgres-interval) package, which `node-postgres` uses.
