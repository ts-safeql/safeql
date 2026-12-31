---
"@ts-safeql/eslint-plugin": patch
---

The message for a query without a type annotation is easier to read. A long type now has one column per line, instead of one wide line after a tab:

```ts
// 🔴 Before:
// Query is missing type annotation
// 	Fix with: { id: number; name: string; bio: string | null; joined_at: Date }
//
// 🟢 After:
// Query is missing type annotation. Fix with:
//
//   {
//     id: number;
//     name: string;
//     bio: string | null;
//     joined_at: Date;
//   }
sql`SELECT id, name, bio, joined_at FROM person`;
```

With `enforceType: "suggest"`, the suggestion in your editor is now called "Add the query's type". It used to repeat the whole message.
