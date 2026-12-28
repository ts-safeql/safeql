import { typescript } from "@ts-safeql/plugin-utils";
import fs from "fs";
import { createRequire } from "module";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

type Tsx = {
  register(options: { namespace: string }): {
    require(id: string, fromFile: string): unknown;
  };
};

type Loader = {
  namespace: string;
  require: (id: string, fromFile: string) => unknown;
  loaded: Set<string>;
};

const INSTALLED_PACKAGE = /[\\/]node_modules[\\/]/;
const BUILT_FILE = /\.[cm]?js$/;

/** Loads TypeScript files of the linted project, with the settings of its `tsconfig.json`. */
export class ProjectFiles {
  private static readonly loaders = new Map<string, Loader>();
  private readonly cache = createRequire(import.meta.url).cache;
  private readonly loader: Loader;

  /** Files loaded for one owner stay loaded when those of another one are loaded or unloaded. */
  constructor(folder: string, owner = folder) {
    const settings = JSON.stringify(buildSettings(folder));
    const key = `${owner}${settings}`;
    const { loaders } = ProjectFiles;
    this.loader = loaders.get(key) ?? createLoader(`safeql-${loaders.size}`, settings);
    loaders.set(key, this.loader);
  }

  load(file: string): Record<string, unknown> {
    const cachedBefore = new Set(Object.keys(this.cache));
    this.loadPackage("typeorm", file);

    try {
      return withColumnTypes(() => toExports(this.require(file)));
    } finally {
      Object.keys(this.cache)
        .filter((key) => !cachedBefore.has(key) && !INSTALLED_PACKAGE.test(key))
        .forEach((key) => this.loader.loaded.add(key));
    }
  }

  /** Loads the version that `fromFile` gets when it imports the package, or else the plugin's. */
  loadPackage(name: string, fromFile: string): unknown {
    const paths = [path.dirname(fromFile), path.dirname(fileURLToPath(import.meta.url))];
    const file = createRequire(import.meta.url).resolve(name, { paths });
    return this.require(file);
  }

  listLoaded(): string[] {
    return this.listCacheKeys().map(toFileName);
  }

  /** Lists what the loaded files export, or only `file` and the files it imports. */
  listExports(file?: string): unknown[] {
    const modules = this.listModules();
    return toExportList(file === undefined ? modules : listImports(file, modules));
  }

  /** Lists what the loaded JavaScript files export, such as those built from the project's source. */
  listBuiltExports(): unknown[] {
    return toExportList(this.listModules().filter(({ id }) => BUILT_FILE.test(toFileName(id))));
  }

  /** Has the next `load` read every file again. */
  unload(): void {
    for (const key of this.listCacheKeys()) {
      delete this.cache[key];
    }
  }

  /**
   * Node remembers where an import of a folder leads, for every loader. While the files of the other
   * loaders are away, it can't lead to one of theirs.
   */
  private require(file: string): unknown {
    if (`${file}?namespace=${this.loader.namespace}` in this.cache) {
      return this.loader.require(file, file);
    }

    const others = Object.entries(this.cache).filter(([key]) => {
      return key.includes("?namespace=safeql-") && !key.endsWith(this.loader.namespace);
    });

    others.forEach(([key]) => delete this.cache[key]);

    try {
      return this.loader.require(file, file);
    } finally {
      Object.assign(this.cache, Object.fromEntries(others));
    }
  }

  private listModules(): NodeJS.Module[] {
    return this.listCacheKeys().flatMap((key) => this.cache[key] ?? []);
  }

  /** tsx marks the files it loads with the namespace, except for JSON. */
  private listCacheKeys(): string[] {
    const { namespace, loaded } = this.loader;

    return Object.keys(this.cache).filter((key) => {
      const isProjectFile = key.endsWith(`namespace=${namespace}`) && !INSTALLED_PACKAGE.test(key);
      return isProjectFile || loaded.has(key);
    });
  }
}

function toExportList(modules: NodeJS.Module[]): unknown[] {
  return modules.flatMap((module) => Object.values(toExports(module.exports)));
}

function toFileName(cacheKey: string): string {
  return cacheKey.split("?namespace=")[0];
}

/** Returns the module of `file` and those it imports, also through other files. */
function listImports(file: string, modules: NodeJS.Module[]): NodeJS.Module[] {
  const found = new Set(modules.filter(({ id }) => toFileName(id) === file));

  for (const { children } of found) {
    children.filter((child) => modules.includes(child)).forEach((child) => found.add(child));
  }

  return [...found];
}

export function findUp(name: string, folder: string): string | undefined {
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
 * tsx applies its settings only to the files that they include. A pattern doesn't match folders such
 * as `.cache` below it, so each parent folder gets its own.
 */
function buildSettings(folder: string): object {
  const tsconfig = findUp("tsconfig.json", folder);

  return {
    extends: tsconfig,
    compilerOptions: { experimentalDecorators: true, ...(tsconfig && readPathOptions(tsconfig)) },
    include: listParents(folder).map((parent) => path.join(parent, "**/*")),
    exclude: [],
  };
}

/** tsx takes its settings from a file. */
function createLoader(namespace: string, settings: string): Loader {
  const tsx = loadTsx();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "safeql-"));
  const file = path.join(folder, "tsconfig.json");
  const previous = process.env.TSX_TSCONFIG_PATH;

  try {
    fs.writeFileSync(file, settings);
    process.env.TSX_TSCONFIG_PATH = file;
    return { namespace, require: tsx.register({ namespace }).require, loaded: new Set() };
  } finally {
    if (previous === undefined) {
      delete process.env.TSX_TSCONFIG_PATH;
    } else {
      process.env.TSX_TSCONFIG_PATH = previous;
    }

    fs.rmSync(folder, { recursive: true });
  }
}

/** Makes the paths of a `tsconfig.json` absolute, because `${configDir}` depends on where the settings are. */
function readPathOptions(tsconfig: string): object {
  const host = { ...typescript.sys, readDirectory: () => [] };
  const { config } = typescript.readConfigFile(tsconfig, typescript.sys.readFile);
  const folder = path.dirname(tsconfig);
  const { options } = typescript.parseJsonConfigFileContent(config, host, folder, {}, tsconfig);
  const { paths, baseUrl, pathsBasePath } = options;

  const entries = Object.entries(paths ?? {}).map(([alias, targets]) => {
    return [alias, targets.map((target) => path.resolve(baseUrl ?? String(pathsBasePath), target))];
  });

  return { baseUrl, paths: paths && Object.fromEntries(entries) };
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
  return typeof exports === "function" ? { ...exports, default: exports } : { ...(exports ?? {}) };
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
