import fs from "fs";
import os from "os";
import path from "path";
import { type Plugin, rolldown } from "rolldown";
import { pathToFileURL } from "url";
import { findFileAbove } from "./project-files";

const REQUIRED_PACKAGE = "\0require:";

const FILE_VARIABLES = {
  __dirname: "safeqlDirname",
  __filename: "safeqlFilename",
  "import.meta.dirname": "safeqlDirname",
  "import.meta.filename": "safeqlFilename",
  "import.meta.url": "safeqlUrl",
};

export class ProjectModules {
  private readonly tsconfig: string | undefined;
  private readonly exports = new Map<string, object>();
  private exportedNames: readonly string[] = [];

  constructor(folder: string) {
    this.tsconfig = findFileAbove(folder, "tsconfig.json");
  }

  async load(files: readonly string[]): Promise<void> {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "safeql-typeorm-"));
    process.once("exit", () => fs.rmSync(folder, { recursive: true, force: true }));

    const bundle = path.join(folder, "bundle.mjs");
    await this.writeBundle(files, bundle);

    const { default: modules } = await import(pathToFileURL(bundle).href);
    files.forEach((file, index) => this.exports.set(file, modules[index]));
  }

  listExports(file: string): unknown[] {
    return Object.values(this.exports.get(file) ?? {}).flat(Infinity);
  }

  listExportedNames(): readonly string[] {
    return this.exportedNames;
  }

  private async writeBundle(files: readonly string[], file: string): Promise<void> {
    const bundle = await rolldown({
      input: ENTRY,
      platform: "node",
      logLevel: "silent",
      tsconfig: this.tsconfig,
      treeshake: false,
      transform: { define: FILE_VARIABLES },
      plugins: [buildEntryPlugin(files), this.buildPackagesPlugin(), FILE_VARIABLES_PLUGIN],
    });

    const { output } = await bundle.write({
      file,
      format: "esm",
      codeSplitting: false,
      strictExecutionOrder: true,
      banner: "var module = {};",
    });

    const [{ modules }] = output;
    this.exportedNames = Object.values(modules).flatMap(({ renderedExports }) => renderedExports);
  }

  private buildPackagesPlugin(): Plugin {
    return {
      name: "safeql-packages",
      async resolveId(id, importer, options) {
        if (importer === undefined || id.startsWith("\0")) {
          return id;
        }

        if (importer.startsWith(REQUIRED_PACKAGE)) {
          return { id, external: true };
        }

        const resolved = await this.resolve(id, importer, { ...options, skipSelf: true });

        if (!resolved || resolved.external || !/[\\/]node_modules[\\/]/.test(resolved.id)) {
          return resolved;
        }

        return `${REQUIRED_PACKAGE}${resolved.id}`;
      },
      load(id) {
        if (id.startsWith(REQUIRED_PACKAGE)) {
          const file = id.slice(REQUIRED_PACKAGE.length);
          return `module.exports = require(${JSON.stringify(file)});`;
        }

        return null;
      },
    };
  }
}

const ENTRY = "\0entry";

function buildEntryPlugin(files: readonly string[]): Plugin {
  const imports = files.map((file, index) => `import * as m${index} from ${JSON.stringify(file)};`);
  const names = files.map((_, index) => `m${index}`);
  const code = `${imports.join("\n")}\nexport default [${names.join(", ")}];`;

  return { name: "safeql-entry", load: (id) => (id === ENTRY ? code : null) };
}

const FILE_VARIABLES_PLUGIN: Plugin = {
  name: "safeql-file-variables",
  transform: {
    filter: { id: /^[^\0].*\.[cm]?[jt]sx?$/, code: /\b__(dir|file)name\b|\bimport\.meta\b/ },
    handler(code, id) {
      const file = path.normalize(id);

      const variables = {
        safeqlDirname: path.dirname(file),
        safeqlFilename: file,
        safeqlUrl: pathToFileURL(file).href,
      };

      const declarations = Object.entries(variables).map(([name, value]) => {
        return `const ${name} = ${JSON.stringify(value)};`;
      });

      return declarations.join(" ") + code;
    },
  },
};
