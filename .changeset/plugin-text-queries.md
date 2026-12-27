---
"@ts-safeql/eslint-plugin": minor
"@ts-safeql/plugin-utils": minor
---

Plugins can check a call that takes its SQL as text, such as `client.query("SELECT 1")`. They return the argument from `resolveQuery`, and SafeQL reads the text and places the errors in it.

```ts
resolveQuery({ node }) {
  const [text] = node.arguments;
  return text?.type === "Literal" ? { kind: "text", node: text, transform: "{type}[]" } : "skip";
}
```
