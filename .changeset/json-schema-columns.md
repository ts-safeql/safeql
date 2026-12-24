---
"@ts-safeql/eslint-plugin": minor
---

A `json` or `jsonb` column is now typed from its JSON Schema, when a `CHECK` constraint matches it with the [pg_jsonschema](https://github.com/supabase/pg_jsonschema) extension.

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

It also works for a domain with the constraint, and inside `jsonb_build_object`, `json_agg` and `to_jsonb`. Overrides still win.
