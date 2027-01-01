import ts from "typescript";

const LIB_DIR = "/lib/";
const LIB_FILES_DIR = "/node_modules/typescript/lib/";

const libFiles = import.meta.glob<string>(
  [
    "/node_modules/typescript/lib/lib.es*.d.ts",
    "/node_modules/typescript/lib/lib.decorators*.d.ts",
  ],
  { query: "?raw", import: "default", eager: true },
);

const compilerOptions: ts.CompilerOptions = {
  strict: true,
  noEmit: true,
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  lib: ["lib.esnext.d.ts"],
  types: [],
};

/** Builds TypeScript programs from files kept in memory. */
export class TypeScriptProgramBuilder {
  private readonly sources = new Map<string, ts.SourceFile>();
  private readonly packageFiles = new Map<string, string>();
  private previous: ts.Program | undefined;

  constructor(private readonly globals: ReadonlyMap<string, string>) {}

  addPackageFiles(files: Readonly<Record<string, string>>): void {
    for (const [name, text] of Object.entries(files)) {
      this.packageFiles.set(name, text);
    }
  }

  build(files: ReadonlyMap<string, string>): ts.Program {
    const edited = new Map([...files].map(([name, text]) => [name, createSource(name, text)]));
    const findSource = (name: string) => edited.get(name) ?? this.findFixedSource(name);

    const host: ts.CompilerHost = {
      getSourceFile: findSource,
      fileExists: (name) => findSource(name) !== undefined,
      readFile: (name) => this.packageFiles.get(name) ?? findSource(name)?.text,
      getDefaultLibFileName: () => `${LIB_DIR}lib.esnext.d.ts`,
      getDefaultLibLocation: () => LIB_DIR,
      getCurrentDirectory: () => "/",
      getCanonicalFileName: (name) => name,
      useCaseSensitiveFileNames: () => true,
      getNewLine: () => "\n",
      writeFile: () => {},
    };

    const names = [...this.globals.keys(), ...files.keys()];
    this.previous = ts.createProgram(names, compilerOptions, host, this.previous);
    return this.previous;
  }

  private findFixedSource(name: string): ts.SourceFile | undefined {
    const text =
      this.globals.get(name) ??
      this.packageFiles.get(name) ??
      libFiles[name.replace(LIB_DIR, LIB_FILES_DIR)];

    if (text !== undefined && !this.sources.has(name)) {
      this.sources.set(name, createSource(name, text));
    }

    return this.sources.get(name);
  }
}

function createSource(name: string, text: string): ts.SourceFile {
  return ts.createSourceFile(name, text, ts.ScriptTarget.ESNext, true);
}
