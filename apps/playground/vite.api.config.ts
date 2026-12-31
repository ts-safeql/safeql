import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mergeConfig, type Plugin } from "vite";
import playground from "./vite.config";

const entries = ["block-network", "check-process", "check-runner", "locked-process"];
const databaseFolder = path.dirname(fileURLToPath(import.meta.resolve("@electric-sql/pglite")));

export default mergeConfig(playground, {
  plugins: [addDatabaseFiles()],
  resolve: { alias: { module: "node:module" } },
  ssr: { noExternal: true },
  build: {
    ssr: true,
    target: "node24",
    outDir: "dist/api",
    rolldownOptions: {
      input: entries.map((name) => path.resolve(import.meta.dirname, `src/api/${name}.ts`)),
      output: { entryFileNames: "[name].mjs", chunkFileNames: "[name]-[hash].mjs" },
    },
  },
});

function addDatabaseFiles(): Plugin {
  return {
    name: "safeql-database-files",
    async generateBundle() {
      for (const fileName of ["pglite.wasm", "pglite.data", "initdb.wasm"]) {
        const source = await fs.readFile(path.join(databaseFolder, fileName));
        this.emitFile({ type: "asset", fileName, source });
      }
    },
  };
}
