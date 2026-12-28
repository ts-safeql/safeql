import fs from "fs";
import { createRequire } from "module";
import os from "os";
import path from "path";

type Tsx = {
  register(options: { namespace: string }): {
    require(id: string, fromFile: string): unknown;
  };
};

type Loader = { namespace: string; require: (id: string, fromFile: string) => unknown };

const INSTALLED_PACKAGE = /[\\/]node_modules[\\/]/;

/** Loads TypeScript files of the linted project, with the settings of its `tsconfig.json`. */
export class ProjectFiles {
  private static readonly loaders = new Map<string | undefined, Loader>();
  private readonly cache = createRequire(import.meta.url).cache;
  private readonly loader: Loader;

  constructor(folder: string) {
    const tsconfig = findUp("tsconfig.json", folder);
    const { loaders } = ProjectFiles;
    this.loader = loaders.get(tsconfig) ?? createLoader(`safeql-${loaders.size}`, folder, tsconfig);
    loaders.set(tsconfig, this.loader);
  }

  load(file: string): Record<string, unknown> {
    this.loadPackage("typeorm", file);
    return withColumnTypes(() => toExports(this.loader.require(file, file)));
  }

  /** Loads the version that `fromFile` gets when it imports the package. */
  loadPackage(name: string, fromFile: string): unknown {
    const file = createRequire(fromFile).resolve(name);
    return this.loader.require(file, file);
  }

  /** Has the next `load` read every file again. */
  unload(): void {
    for (const key of this.listCacheKeys()) {
      delete this.cache[key];
    }
  }

  private listCacheKeys(): string[] {
    return Object.keys(this.cache).filter((key) => {
      return key.endsWith(`namespace=${this.loader.namespace}`) && !INSTALLED_PACKAGE.test(key);
    });
  }
}

function findUp(name: string, folder: string): string | undefined {
  const file = path.join(folder, name);
  const parent = path.dirname(folder);

  if (fs.existsSync(file)) {
    return file;
  }

  return parent === folder ? undefined : findUp(name, parent);
}

function listParents(folder: string): string[] {
  const parent = path.dirname(folder);
  return parent === folder ? [folder] : [folder, ...listParents(parent)];
}

/**
 * tsx takes its settings from a file, and applies them only to the files that it includes. A
 * pattern doesn't match folders such as `.cache` below it, so each parent folder gets its own.
 */
function createLoader(namespace: string, folder: string, tsconfig: string | undefined): Loader {
  const tsx = loadTsx();
  const settingsFolder = fs.mkdtempSync(path.join(os.tmpdir(), "safeql-"));
  const settings = path.join(settingsFolder, "tsconfig.json");
  const previous = process.env.TSX_TSCONFIG_PATH;

  const content = {
    extends: tsconfig,
    compilerOptions: { experimentalDecorators: true },
    include: listParents(folder).map((parent) => path.join(parent, "**/*")),
    exclude: [],
  };

  try {
    fs.writeFileSync(settings, JSON.stringify(content));
    process.env.TSX_TSCONFIG_PATH = settings;
    return { namespace, require: tsx.register({ namespace }).require };
  } finally {
    if (previous === undefined) {
      delete process.env.TSX_TSCONFIG_PATH;
    } else {
      process.env.TSX_TSCONFIG_PATH = previous;
    }

    fs.rmSync(settingsFolder, { recursive: true });
  }
}

/** tsx leaves out the types that TypeORM reads for a plain `@Column()`, so it gets `Object` for them. */
function withColumnTypes<T>(load: () => T): T {
  const { getMetadata } = Reflect;

  Reflect.getMetadata = (key: unknown, ...target: [object, (string | symbol)?]) => {
    const value: unknown = Reflect.apply(getMetadata, Reflect, [key, ...target]);
    return value === undefined && key === "design:type" ? Object : value;
  };

  try {
    return load();
  } finally {
    Reflect.getMetadata = getMetadata;
  }
}

function toExports(exports: unknown): Record<string, unknown> {
  return typeof exports === "function" ? { default: exports } : { ...(exports ?? {}) };
}

function loadTsx(): Tsx {
  try {
    const tsx: Tsx = createRequire(import.meta.url)("tsx/cjs/api");
    return tsx;
  } catch (cause) {
    throw new Error(
      'SafeQL could not load "tsx", which is required to load your TypeORM files. ' +
        "Install it in your project (e.g. `npm i -D tsx`).",
      { cause },
    );
  }
}
