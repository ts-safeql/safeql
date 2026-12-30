---
"@ts-safeql/plugin-utils": patch
---

A plugin can now pass any TypeScript node to `findExpression`, without a cast. It returns `null` when the node isn't an expression:

```ts
// 🔴 Before: Argument of type 'Node' is not assignable to parameter of type 'Expression'
// 🟢 After:  no error
findExpression(tsNode.parent);
```
