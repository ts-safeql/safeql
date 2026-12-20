---
"@ts-safeql/eslint-plugin": patch
---

SafeQL stays correct in a database that defines its own cast, function or operator under a built-in name. Such a database could crash SafeQL, make a join on a `NOT NULL` foreign key nullable, or keep a schema change from being picked up.
