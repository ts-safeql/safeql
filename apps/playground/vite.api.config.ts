import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, mergeConfig, type Plugin } from "vite";
import playground from "./vite.config";

process.env.SAFEQL_API_BUILD = "1";

const outputDir = path.resolve(import.meta.dirname, ".vercel/output");
const functionDir = path.join(outputDir, "functions/check.func");
const pgliteDir = path.dirname(fileURLToPath(import.meta.resolve("@electric-sql/pglite")));

const functionConfig = {
  runtime: "nodejs24.x",
  handler: "index.mjs",
  launcherType: "Nodejs",
  maxDuration: 60,
  memory: 1024,
};

const siteConfig = {
  version: 3,
  routes: [{ handle: "filesystem" }, { src: "/llms\\.txt", dest: "/check" }],
};

/** Builds the API as a function of Vercel, next to the page. */
export default mergeConfig(
  playground,
  defineConfig({
    plugins: [addVercelFiles()],
    ssr: { noExternal: true },
    build: {
      ssr: true,
      target: "node24",
      outDir: functionDir,
      rolldownOptions: {
        input: ["index", "check-process"].map((name) => {
          return path.resolve(import.meta.dirname, `src/api/${name}.ts`);
        }),
        output: { entryFileNames: "[name].mjs", chunkFileNames: "[name]-[hash].mjs" },
      },
    },
  }),
);

function addVercelFiles(): Plugin {
  return {
    name: "safeql-vercel-files",
    async closeBundle() {
      delete process.env.SAFEQL_API_BUILD;
      await fs.writeFile(path.join(outputDir, "config.json"), JSON.stringify(siteConfig));
      await fs.writeFile(path.join(functionDir, ".vc-config.json"), JSON.stringify(functionConfig));

      for (const name of ["pglite.wasm", "pglite.data", "initdb.wasm"]) {
        await fs.copyFile(path.join(pgliteDir, name), path.join(functionDir, name));
      }
    },
  };
}
