import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mergeConfig, type Plugin } from "vite";
import host from "./vercel.json" with { type: "json" };
import playground from "./vite.config";

const FUNCTION_FOLDER = "functions/check.func";
const entries = ["index", "block-network", "check-process", "check-runner", "locked-process"];
const databaseFolder = path.dirname(fileURLToPath(import.meta.resolve("@electric-sql/pglite")));

const functionConfig = {
  runtime: "nodejs24.x",
  handler: "index.mjs",
  launcherType: "Nodejs",
  memory: 4096,
  maxDuration: 30,
};

const siteConfig = {
  version: 3,
  routes: [
    ...host.headers.map(({ source, headers }) => ({
      src: source,
      headers: Object.fromEntries(headers.map(({ key, value }) => [key, value])),
      continue: true,
    })),
    { handle: "filesystem" },
    { src: "/llms\\.txt", dest: "/check" },
  ],
};

/** Builds the API as a function of Vercel. `pnpm build:vercel` adds the page next to it. */
export default mergeConfig(playground, {
  plugins: [addVercelFiles()],
  resolve: { alias: { module: "node:module" } },
  ssr: { noExternal: true },
  build: {
    ssr: true,
    target: "node24",
    outDir: ".vercel/output",
    rolldownOptions: {
      input: entries.map((name) => path.resolve(import.meta.dirname, `src/api/${name}.ts`)),
      output: {
        entryFileNames: `${FUNCTION_FOLDER}/[name].mjs`,
        chunkFileNames: `${FUNCTION_FOLDER}/[name]-[hash].mjs`,
      },
    },
  },
});

function addVercelFiles(): Plugin {
  return {
    name: "safeql-vercel-files",
    async generateBundle() {
      const addFile = (fileName: string, source: string | Uint8Array) => {
        this.emitFile({ type: "asset", fileName, source });
      };

      addFile("config.json", JSON.stringify(siteConfig));
      addFile(`${FUNCTION_FOLDER}/.vc-config.json`, JSON.stringify(functionConfig));

      for (const name of ["pglite.wasm", "pglite.data", "initdb.wasm"]) {
        addFile(`${FUNCTION_FOLDER}/${name}`, await fs.readFile(path.join(databaseFolder, name)));
      }
    },
  };
}
