import ts from "typescript";
import * as typeorm from "typeorm/browser";
import * as entitySchemaTransformer from "typeorm/browser/entity-schema/EntitySchemaTransformer.js";
import * as entityMetadataBuilder from "typeorm/browser/metadata-builder/EntityMetadataBuilder.js";
import { PlatformTools } from "typeorm/browser/platform/PlatformTools.js";
import { readEditorFile } from "./editor-files";
import { keepSetup } from "./project-setup";

const packages: Record<string, unknown> = {
  typeorm,
  "typeorm/entity-schema/EntitySchemaTransformer.js": entitySchemaTransformer,
  "typeorm/metadata-builder/EntityMetadataBuilder.js": entityMetadataBuilder,
  "reflect-metadata": {},
};

const compilerOptions: ts.CompilerOptions = {
  module: ts.ModuleKind.CommonJS,
  target: ts.ScriptTarget.ES2022,
  experimentalDecorators: true,
  esModuleInterop: true,
};

/** TypeORM asks for the "pg" driver when a data source is created, and only uses it to connect. */
PlatformTools.load = () => ({});

export function findUp(): undefined {
  return undefined;
}

/** Runs the entities and the data source of the editor, as SafeQL does with the entity files of a project. */
export class ProjectFiles {
  private readonly loaded = new Map<string, Record<string, unknown>>();

  load(file: string): Record<string, unknown> {
    const exports = this.loaded.get(file) ?? runWithColumnTypes(() => this.run(file));
    this.loaded.set(file, exports);
    return exports;
  }

  loadPackage(name: string): unknown {
    if (!(name in packages)) {
      throw new Error(`The playground can't run code that imports "${name}".`);
    }

    return packages[name];
  }

  listLoaded(): string[] {
    return [...this.loaded.keys()];
  }

  listExports(): unknown[] {
    return [...this.loaded.values()].flatMap((exports) => Object.values(exports));
  }

  listBuiltExports(): unknown[] {
    return [];
  }

  unload(): void {
    this.loaded.clear();
  }

  private run(file: string): Record<string, unknown> {
    const code = keepSetup(readEditorFile(file));
    const { outputText } = ts.transpileModule(code, { compilerOptions });
    const exports: Record<string, unknown> = {};
    const run = new Function("exports", "require", outputText);
    run(exports, (name: string) => this.loadPackage(name));
    return exports;
  }
}

/** TypeORM reads the type of a plain `@Column()`, which SafeQL leaves out of the compiled code too. */
function runWithColumnTypes<T>(run: () => T): T {
  const { getMetadata } = Reflect;

  Reflect.getMetadata = (key: unknown, ...target: [object, (string | symbol)?]) => {
    const value: unknown = Reflect.apply(getMetadata, Reflect, [key, ...target]);
    return value === undefined && key === "design:type" ? Object : value;
  };

  try {
    return run();
  } finally {
    Reflect.getMetadata = getMetadata;
  }
}
