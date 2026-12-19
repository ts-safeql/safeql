---
"@ts-safeql/eslint-plugin": minor
---

Columns of a set-returning `LANGUAGE sql` function in `FROM` take their nullability from the function's body, the same way view columns do.

- A function that returns `SETOF member` keeps the `NOT NULL` columns of `member` non-null.
- `RETURNS TABLE`, OUT parameters and column definition lists.
- Text and `BEGIN ATOMIC` bodies.
- Arguments, defaults, `VARIADIC`, overloads and `STRICT`.
- The function's own `search_path`, with `"$user"` read as the owner of a `SECURITY DEFINER` function.
- Columns stay nullable when the body can't be read, such as another language or more than one statement.
