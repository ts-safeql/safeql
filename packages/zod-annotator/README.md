# @ts-safeql/zod-annotator

Lets a SafeQL plugin check a Zod schema passed to a SQL tag against the query's real result, and fix the schema when they differ.

## Install

```sh
npm install @ts-safeql/zod-annotator
```

## Usage

```ts
import { definePlugin } from "@ts-safeql/plugin-utils";
import { createZodAnnotator } from "@ts-safeql/zod-annotator";

export default definePlugin({
  name: "my-library",
  package: "safeql-plugin-my-library",
  setup() {
    return {
      onTarget({ node }) {
        if (node.tag.type === "CallExpression") {
          return { typeCheck: createZodAnnotator() };
        }
        return undefined;
      },
    };
  },
});
```

The schema is the tag's first argument, as in ``sql.type(schema)`...` ``. Pass `{ schemaArgIndex }` when it is another one.

Read the docs at https://safeql.dev/guide/plugins.html.
