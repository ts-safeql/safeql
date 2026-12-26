---
"@ts-safeql/eslint-plugin": minor
---

A `json` or `jsonb` column that the database checks against a JSON Schema is now typed from that schema instead of `any`. There is nothing to configure: SafeQL reads the `CHECK` constraint that the [pg_jsonschema](https://github.com/supabase/pg_jsonschema) extension enforces.

```sql
CREATE TABLE member (
  profile jsonb NOT NULL CHECK (jsonb_matches_schema('{
    "type": "object",
    "properties": { "name": { "type": "string" }, "age": { "type": "integer" } },
    "required": ["name"]
  }', profile))
);
```

```ts
// before: { profile: any }
// after:  { profile: { name: string; age?: number } }
sql`SELECT profile FROM member`;
```

If your database already has such a constraint, an annotation of that column that differs from the schema is now reported, with the schema's type offered as the fix. `overrides.columns` keeps a type of your own.
