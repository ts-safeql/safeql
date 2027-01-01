import { createHash } from "node:crypto";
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
  "plugins/typeorm/src/migrate.ts": "migrate.ts",
  "plugins/typeorm/src/project-files.ts": "project-files.ts",
};

/** The modules of Node.js, or for it, that SafeQL imports, and what the browser gets instead. */
const browserModules: Record<string, string> = {
  crypto: path.join(platformDir, "crypto.ts"),
  fs: path.join(platformDir, "fs.ts"),
  module: path.join(platformDir, "module.ts"),
  tinyglobby: path.join(platformDir, "tinyglobby.ts"),
};

/** TypeORM leaves its PostgreSQL driver out of browser builds. */
const POSTGRES_DRIVER = fileURLToPath(
  import.meta.resolve("typeorm/browser/driver/postgres/PostgresDriver.js"),
);

export default defineConfig({
  plugins: [useBrowserFiles(), packageTypes(import.meta.dirname), contentSecurityPolicy()],
  resolve: {
    alias: {
      ...Object.fromEntries(
        ["engine", "parser", "plugin-utils", "shared", "zod-annotator"].map((name) => [
          `@ts-safeql/${name}`,
          path.join(packagesDir, name, "src/index.ts"),
        ]),
      ),
      ...Object.fromEntries(
        ["kysely", "postgres-js", "slonik", "typeorm"].map((name) => [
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
  optimizeDeps: {
    exclude: ["@electric-sql/pglite"],
    rolldownOptions: { plugins: [useBrowserFiles()] },
  },
});

/**
 * A second layer under the headers in `vercel.json`, which hold the policy that counts: a worker
 * follows the policy of its own response and ignores the one in the page. The page's theme script
 * runs inline, so its hash is allowed. Only the built page carries the policy; the dev server needs
 * inline scripts and its own socket.
 */
function contentSecurityPolicy(): Plugin {
  const directives = [
    "default-src 'self'",
    "img-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ];

  return {
    name: "safeql-content-security-policy",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(html) {
        const inlineScripts = [
          ...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g),
        ];
        const hashes = inlineScripts.map(
          ([, body]) => `'sha256-${createHash("sha256").update(body).digest("base64")}'`,
        );
        const content = [
          ...directives,
          `script-src 'self' 'unsafe-eval' ${hashes.join(" ")}`.trimEnd(),
        ].join("; ");

        return [
          {
            tag: "meta",
            attrs: { "http-equiv": "Content-Security-Policy", content },
            injectTo: "head-prepend",
          },
        ];
      },
    },
  };
}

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

      if (isBuiltForBrowser && source.endsWith("/postgres/PostgresDriver")) {
        return POSTGRES_DRIVER;
      }

      const resolved = await this.resolve(source, importer, { skipSelf: true });
      if (!resolved) return null;

      return replacements.get(resolved.id) ?? null;
    },
  };
}
