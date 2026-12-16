# @ts-safeql/plugin-utils

Helpers for writing SafeQL plugins, which teach SafeQL how a SQL library builds its queries.

## Install

```sh
npm install @ts-safeql/plugin-utils
```

## Usage

```ts
import { definePlugin } from "@ts-safeql/plugin-utils";

export default definePlugin({
  name: "my-library",
  package: "safeql-plugin-my-library",
  setup() {
    return {
      connectionDefaults: {
        overrides: {
          types: { json: "JsonToken" },
        },
      },
    };
  },
});
```

`@ts-safeql/plugin-utils/testing` exports `PluginTestDriver`, which shows the SQL your plugin builds from a piece of code.

Read the docs at https://safeql.dev/guide/plugins.html.
