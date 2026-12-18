---
"@ts-safeql/eslint-plugin": major
"@ts-safeql/plugin-auth-aws": major
"@ts-safeql/plugin-kysely": major
"@ts-safeql/plugin-postgres-js": major
"@ts-safeql/plugin-slonik": major
"@ts-safeql/plugin-utils": major
"@ts-safeql/sql-tag": major
"@ts-safeql/zod-annotator": major
---

Every `@ts-safeql` package now ships as ES modules only and needs Node.js 22.12 or later (`>=22.12.0`). These Node.js versions load ES modules with `require()`, so an `eslint.config.cjs` keeps working: `require("@ts-safeql/eslint-plugin/config")` returns the config as before.

All `@ts-safeql` packages now share one version number and are released together, starting at 6.0.0. Packages that were on 0.x or 4.x move straight to 6.0.0. Install the same version of every `@ts-safeql` package you use.
