import { defineBuildConfig } from "unbuild";

export default defineBuildConfig([
  {
    entries: ["src/index", "src/tokens"],
    declaration: true,
    sourcemap: true,
  },
]);
