---
layout: doc
---

# SafeQL :heart: Prisma

SafeQL is compatible with [Prisma](https://www.prisma.io/) which [supports raw queries](https://www.prisma.io/docs/concepts/components/prisma-client/raw-database-access) as well, and very straightforward to use!

::: tip DEMO
Check out [@ts-safeql-demos/prisma](https://github.com/ts-safeql/safeql/tree/main/demos/prisma) for a working example.
:::

:::tabs key:eslintrc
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
      // this will lint syntax that matches
      // `prisma.$queryRaw` or `prisma.$executeRaw`
      { tag: "prisma.+($queryRaw|$executeRaw)", transform: "{type}[]" },
    ],
  })
);
```

== Legacy Config

1. Add `@ts-safeql/eslint-plugin` to your ESLint plugins:

```json{3}
// .eslintrc.json

{
  "plugins": [..., "@ts-safeql/eslint-plugin"],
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
              // this will lint syntax that matches
              // `prisma.$queryRaw` or `prisma.$executeRaw`
              {
                "tag": "prisma.+($queryRaw|$executeRaw)",
                "transform": "{type}[]"
              }
            ]
          }
        ]
      }
    ]
  }
}
```

:::

Once you've set up your configuration, you can start linting your queries. The example below uses Prisma 7, where the client is generated into your project and connects through a [driver adapter](https://www.prisma.io/docs/orm/v7/core-concepts/supported-databases/database-drivers). On Prisma 6 and earlier, `PrismaClient` is imported from `@prisma/client` and created with `new PrismaClient()`. The SafeQL configuration is the same for both.

```typescript
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client";

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

// Before:
const query = prisma.$queryRaw`SELECT idd FROM users`;
                                      ~~~ Error: column "idd" does not exist // [!code error]

// After bug fix:
const query = prisma.$queryRaw`SELECT id FROM users`;
              ~~~~~~~~~~~~~~~~ Error: Query is missing type annotation // [!code error]

// After: ✅
const query = prisma.$queryRaw<{ id: number; }[]>`SELECT id FROM users`;
```

## Numbers without a column

What `SELECT ${id} AS id` returns depends on how Prisma connects. Prisma 6 and earlier return a `bigint`, and a driver adapter, as in Prisma 7, returns text. SafeQL types it as `number`. Write `${id}::int`, which is a `number` in every version.
