---
"@ts-safeql/eslint-plugin": patch
---

Reading a JSON key that the column's schema forbids is now typed `null` instead of `any`, so SafeQL catches reads it used to wave through.

A misspelled key like `settings->'tehme'` (for `theme`) now reports a type mismatch instead of silently passing. This also surfaces a correctly spelled key that only some branches of a `oneOf` allow: it narrows from `any` to e.g. `number | null`, so an annotation that ignored the forbidding branch now fails.
