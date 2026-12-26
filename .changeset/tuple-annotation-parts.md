---
"@ts-safeql/eslint-plugin": patch
---

A tuple in a type annotation now matches however you write it: with a named type, with labels, or over several lines. With `transform: "[{type}[], number]"`, SafeQL reported `[User[], number]` as wrong, although `User` had exactly the columns of the query.
