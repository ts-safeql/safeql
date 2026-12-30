---
"@ts-safeql/eslint-plugin": patch
"@ts-safeql/plugin-utils": patch
---

The published files no longer have a hash in their names, so a `pnpm patch` can also fit the next release:

```sh
# 🔴 Before: a new name when the code changes
dist/shared/eslint-plugin.CX-lprjy.mjs
# 🟢 After:  the same name
dist/shared/index.mjs
```
