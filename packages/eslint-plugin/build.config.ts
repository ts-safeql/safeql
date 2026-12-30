import { defineBuildConfig } from "unbuild";

export default defineBuildConfig([
  {
    entries: ["src/index", "src/config", "src/workers/check-sql.worker.ts"],
    declaration: true,
    sourcemap: true,
    rollup: {
      inlineDependencies: true,
      output: {
        chunkFileNames: ({ moduleIds }) => {
          const hasRules = moduleIds.some((id) => id.endsWith("/src/rules/index.ts"));
          return hasRules ? "shared/rules.mjs" : "shared/engine.mjs";
        },
      },
    },
    hooks: {
      "rollup:dts:options": (_, options) => {
        options.plugins.push({
          name: "name-shared-types",
          outputOptions: (output) => ({
            ...output,
            chunkFileNames: `shared/${output.entryFileNames}`.replace("[name]", "types"),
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
