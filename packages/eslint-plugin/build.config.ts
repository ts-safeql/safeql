import { defineBuildConfig } from "unbuild";

export default defineBuildConfig([
  {
    entries: ["src/index", "src/config", "src/workers/check-sql.worker.ts"],
    declaration: true,
    sourcemap: true,
    rollup: {
      inlineDependencies: true,
    },
    externals: ["libpg-query"],
    hooks: {
      "rollup:dts:options": (_, options) => {
        options.plugins.push({
          name: "drop-module-exports-type",
          renderChunk: (code) => code.replace(/\w+ as "\\"module\.exports\\"", /, ""),
        });
      },
    },
  },
]);
