import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import type { Plugin } from "vite";

const PREFIX = "virtual:package-types/";
const NODE_MODULES = "/node_modules/";

const compilerOptions: ts.CompilerOptions = {
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  types: [],
};

/** Gives the page the type files of an npm package, and those of every package they import. */
export function packageTypes(projectDir: string): Plugin {
  return {
    name: "safeql-package-types",
    resolveId: (id) => (id.startsWith(PREFIX) ? `\0${id}` : undefined),
    load(id) {
      if (!id.startsWith(`\0${PREFIX}`)) {
        return undefined;
      }

      const files = readTypeFiles(projectDir, id.slice(PREFIX.length + 1));
      return `export default JSON.parse(${JSON.stringify(JSON.stringify(files))});`;
    },
  };
}

function readTypeFiles(projectDir: string, packageName: string): Record<string, string> {
  const entry = path.join(projectDir, "package-types-entry.ts");
  const host = ts.createCompilerHost(compilerOptions);
  const { fileExists, getSourceFile } = host;

  host.fileExists = (name) => name === entry || fileExists(name);
  host.getSourceFile = (name, target) => {
    return name === entry
      ? ts.createSourceFile(name, `export * from "${packageName}";`, target)
      : getSourceFile(name, target);
  };

  const program = ts.createProgram([entry], compilerOptions, host);

  const typeFiles = program
    .getSourceFiles()
    .map(({ fileName }) => fileName)
    .filter(
      (name) =>
        name.includes(NODE_MODULES) &&
        !program.isSourceFileDefaultLibrary(program.getSourceFile(name)!),
    );

  const packageFiles = new Set(typeFiles.map(findPackageFile));
  const files = [...packageFiles, ...typeFiles];
  return Object.fromEntries(files.map((name) => [toFlatPath(name), fs.readFileSync(name, "utf8")]));
}

function findPackageFile(file: string): string {
  const root = file.lastIndexOf(NODE_MODULES) + NODE_MODULES.length;
  const [first, second] = file.slice(root).split("/");
  const name = first.startsWith("@") ? `${first}/${second}` : first;
  return `${file.slice(0, root)}${name}/package.json`;
}

/** pnpm keeps each package in a folder of its own. The page has one folder for all of them. */
function toFlatPath(file: string): string {
  return file.slice(file.lastIndexOf(NODE_MODULES));
}
