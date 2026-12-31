import path from "node:path";
import { normalizePath, type Plugin } from "vite";
import { mergeConfig } from "vitest/config";
import shared from "../../vitest.shared";
import host from "./vercel.json" with { type: "json" };

const packagesDir = path.resolve(import.meta.dirname, "../../packages");
const platformDir = path.resolve(import.meta.dirname, "src/platform");

/** PGlite runs PostgreSQL 19, and error messages differ between versions. */
const SERVER_LIKE_PGLITE = "postgres://postgres:postgres@localhost:55419/postgres";

/** The files of SafeQL that only run in Node.js, and what the browser gets instead. */
const browserFiles: Record<string, string> = {
  "parser/src/decode.ts": "decode.ts",
  "plugin-utils/src/ts.ts": "typescript.ts",
};

const headers = Object.fromEntries(host.headers[0].headers.map(({ key, value }) => [key, value]));

export default mergeConfig(shared, {
  plugins: [useBrowserFiles()],
  server: { headers },
  resolve: {
    alias: {
      ...Object.fromEntries(
        ["engine", "parser", "plugin-utils", "shared"].map((name) => [
          `@ts-safeql/${name}`,
          path.join(packagesDir, name, "src/index.ts"),
        ]),
      ),
      module: path.join(platformDir, "module.ts"),
      postgres: path.join(platformDir, "postgres.ts"),
    },
  },
  define: { "process.env": "{}" },
  worker: { format: "es", plugins: () => [useBrowserFiles()] },
  optimizeDeps: { exclude: ["@electric-sql/pglite"] },
  test: {
    env: { SAFEQL_TEST_DATABASE_URL: SERVER_LIKE_PGLITE },
    server: { deps: { external: [/\/packages\/.*\/dist\//] } },
  },
});

function useBrowserFiles(): Plugin {
  const replacements = new Map(
    Object.entries(browserFiles).map(([file, replacement]) => [
      normalizePath(path.join(packagesDir, file)),
      normalizePath(path.join(platformDir, replacement)),
    ]),
  );

  return {
    name: "safeql-browser-files",
    enforce: "pre",
    async resolveId(source, importer) {
      const resolved = await this.resolve(source, importer, { skipSelf: true });
      return resolved && replacements.get(resolved.id);
    },
  };
}
