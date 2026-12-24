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
      onTarget({ node, context }) {
        const { tag } = node;

        if (tag.type !== "CallExpression" || tag.callee.type !== "MemberExpression") {
          return undefined;
        }

        const { object } = tag.callee;

        if (object.type !== "Identifier") {
          return undefined;
        }

        const isLibraryTag = context.types.isImportedFrom({
          node: object,
          moduleName: "my-library",
        });

        return isLibraryTag ? { typeCheck: createZodAnnotator() } : undefined;
      },
    };
  },
});
```

The schema is the tag's first argument, as in ``sql.type(schema)`...` ``. Pass `{ schemaArgIndex }` when it is another one. When the call only names a schema declared elsewhere, as in ``sql.typeAlias("user")`...` ``, pass `{ schemaResultProperty }`: the property of the tag's result that is typed as the schema.

Read the docs at https://safeql.dev/guide/plugins.html.
