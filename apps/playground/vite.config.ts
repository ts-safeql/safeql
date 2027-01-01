import path from "node:path";
import { fileURLToPath } from "node:url";
import { packageTypes } from "./package-types";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

const isBuiltForBrowser = process.env.VITEST === undefined;
const packagesDir = path.resolve(import.meta.dirname, "../../packages");
const platformDir = path.resolve(import.meta.dirname, "src/platform");

/** PGlite runs PostgreSQL 19, and error messages differ between versions. */
const SERVER_LIKE_PGLITE = "postgres://postgres:postgres@localhost:55419/postgres";

/** The files of SafeQL that only run in Node.js, and what the browser gets instead. */
const browserFiles: Record<string, string> = {
  "parser/src/decode.ts": "decode.ts",
  "plugin-utils/src/load-module.ts": "load-module.ts",
  "plugin-utils/src/ts.ts": "typescript.ts",
  "plugins/kysely/src/migrate.ts": "migrate.ts",
};

/** The modules of Node.js that SafeQL imports, and what the browser gets instead. */
const browserModules: Record<string, string> = {
  module: path.join(platformDir, "module.ts"),
};

export default defineConfig({
  plugins: [useBrowserFiles(), packageTypes(import.meta.dirname)],
  resolve: {
    alias: {
      ...Object.fromEntries(
        ["engine", "parser", "plugin-utils", "shared", "zod-annotator"].map((name) => [
          `@ts-safeql/${name}`,
          path.join(packagesDir, name, "src/index.ts"),
        ]),
      ),
      ...Object.fromEntries(
        ["kysely", "postgres-js", "slonik"].map((name) => [
          `@ts-safeql/plugin-${name}`,
          path.join(packagesDir, "plugins", name, "src/index.ts"),
        ]),
      ),
      path: fileURLToPath(import.meta.resolve("path-browserify")),
      postgres: path.join(platformDir, "postgres.ts"),
    },
  },
  define: { "process.env": "{}" },
  worker: { format: "es", plugins: () => [useBrowserFiles(), packageTypes(import.meta.dirname)] },
  test: {
    testTimeout: 30_000,
    env: { SAFEQL_TEST_DATABASE_URL: SERVER_LIKE_PGLITE },
    server: { deps: { external: [/\/packages\/.*\/dist\//] } },
  },
  optimizeDeps: { exclude: ["@electric-sql/pglite"] },
});

function useBrowserFiles(): Plugin {
  const replacements = new Map(
    Object.entries(browserFiles).map(([file, replacement]) => [
      path.join(packagesDir, file),
      path.join(platformDir, replacement),
    ]),
  );

  return {
    name: "safeql-browser-files",
    enforce: "pre",
    async resolveId(source, importer) {
      if (isBuiltForBrowser && importer?.startsWith(packagesDir)) {
        const replacement = browserModules[source.replace(/^node:/, "")];
        if (replacement) return replacement;
      }

      const resolved = await this.resolve(source, importer, { skipSelf: true });
      if (!resolved) return null;

      return replacements.get(resolved.id) ?? null;
    },
  };
}
