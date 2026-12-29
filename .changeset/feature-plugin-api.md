---
"@ts-safeql/plugin-utils": minor
---

Add to the plugin API:

- `resolveQuery` can return SQL that is passed as text.
- `transform`, returned from `onTarget`, says what a tag returns.
- `checksChoices` checks queries that choose between fragments.
- `createShadowDatabase` runs migrations in the plugin's own database.
