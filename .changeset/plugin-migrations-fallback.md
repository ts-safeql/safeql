---
"@ts-safeql/eslint-plugin": minor
"@ts-safeql/plugin-utils": minor
---

A plugin's `migrate` hook can return `false` when it finds no migrations of its own. SafeQL then runs the `.sql` files in `migrationsDir`, so one plugin can support both kinds of migrations.
