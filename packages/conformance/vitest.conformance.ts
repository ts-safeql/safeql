import os from "node:os";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@ts-safeql/engine": fileURLToPath(new URL("../engine/src/index.ts", import.meta.url)),
      "@ts-safeql/shared": fileURLToPath(new URL("../shared/src/index.ts", import.meta.url)),
    },
  },
  test: {
    include: ["src/corpus.conformance.spec.ts"],
    globalSetup: ["src/conformance.setup.ts"],
    maxConcurrency: Math.max(4, os.availableParallelism()),
    hookTimeout: 120_000,
  },
});
