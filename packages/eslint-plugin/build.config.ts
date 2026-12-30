import { defineBuildConfig } from "unbuild";

export default defineBuildConfig([
  {
    entries: ["src/index", "src/config", "src/workers/check-sql.worker.ts"],
    declaration: true,
    sourcemap: true,
    rollup: {
      inlineDependencies: true,
      output: { chunkFileNames: "shared/[name].mjs" },
    },
    hooks: {
      "rollup:dts:options": (_, options) => {
        options.plugins.push({
          name: "name-shared-types-without-hash",
          outputOptions: (output) => ({
            ...output,
            chunkFileNames: `shared/${output.entryFileNames}`,
          }),
        });

        options.plugins.push({
          name: "drop-module-exports-type",
          renderChunk: (code) => code.replace(/\w+ as "\\"module\.exports\\"", /, ""),
        });
      },
    },
  },
]);
