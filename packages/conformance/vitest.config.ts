import { fileURLToPath } from "node:url";
import { defineConfig, mergeConfig } from "vitest/config";
import shared from "../../vitest.shared";

export default mergeConfig(
  shared,
  defineConfig({
    resolve: {
      alias: {
        "@ts-safeql/engine": fileURLToPath(new URL("../engine/src/index.ts", import.meta.url)),
        "@ts-safeql/shared": fileURLToPath(new URL("../shared/src/index.ts", import.meta.url)),
      },
    },
    test: { exclude: ["src/corpus.conformance.spec.ts"] },
  }),
);
