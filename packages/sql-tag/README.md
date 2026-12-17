# @ts-safeql/sql-tag

A `sql` template tag that turns a query and its values into a parameterized query, so values never end up inside the SQL text.

## Install

```sh
npm install @ts-safeql/sql-tag
```

## Usage

```ts
import { Client } from "pg";
import { sql } from "@ts-safeql/sql-tag";

const client = new Client();
await client.connect();

const userId = 1;
const { rows } = await client.query(sql`SELECT * FROM users WHERE id = ${userId}`);
// same as client.query("SELECT * FROM users WHERE id = $1", [userId])
```

`createTypedSqlTag<T>()` makes a tag that accepts only values of type `T`, and can transform each value first.

Read the docs at https://safeql.dev/libraries/sql-tag/introduction.html.
