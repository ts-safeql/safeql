---
"@ts-safeql/generate": patch
"@ts-safeql/eslint-plugin": patch
---

Keep `->>` and `#>>` results nullable when their operands are known to be non-null, as in `COALESCE(data, '{}') ->> 'key'` or `data ->> 'key'` with `WHERE data IS NOT NULL`, since a missing key still returns `NULL`.
