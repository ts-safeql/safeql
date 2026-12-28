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

type Loader = { require: (id: string, fromFile: string) => unknown; cacheKeys: Set<string> };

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
    const cachedBefore = new Set(Object.keys(this.cache));
    this.loadPackage("typeorm", file);

    try {
      return withColumnTypes(() => toExports(this.loader.require(file, file)));
    } finally {
      Object.keys(this.cache)
        .filter((key) => !cachedBefore.has(key) && !INSTALLED_PACKAGE.test(key))
        .forEach((key) => this.loader.cacheKeys.add(key));
    }
  }

  /** Loads the version that `fromFile` gets when it imports the package, or else the plugin's. */
  loadPackage(name: string, fromFile: string): unknown {
    const paths = [path.dirname(fromFile), path.dirname(fileURLToPath(import.meta.url))];
    const file = createRequire(import.meta.url).resolve(name, { paths });
    return this.loader.require(file, file);
  }

  /** Has the next `load` read every file again. */
  unload(): void {
    for (const key of this.loader.cacheKeys) {
      delete this.cache[key];
    }

    this.loader.cacheKeys.clear();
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
    compilerOptions: { experimentalDecorators: true, paths: tsconfig && readPaths(tsconfig) },
    include: listParents(folder).map((parent) => path.join(parent, "**/*")),
    exclude: [],
  };

  try {
    fs.writeFileSync(settings, JSON.stringify(content));
    process.env.TSX_TSCONFIG_PATH = settings;
    return { require: tsx.register({ namespace }).require, cacheKeys: new Set() };
  } finally {
    if (previous === undefined) {
      delete process.env.TSX_TSCONFIG_PATH;
    } else {
      process.env.TSX_TSCONFIG_PATH = previous;
    }

    fs.rmSync(settingsFolder, { recursive: true });
  }
}

/** Returns the path aliases as absolute paths, because `${configDir}` depends on where the settings are. */
function readPaths(tsconfig: string): Record<string, string[]> | undefined {
  const host = { ...typescript.sys, readDirectory: () => [] };
  const { config } = typescript.readConfigFile(tsconfig, typescript.sys.readFile);
  const folder = path.dirname(tsconfig);
  const parsed = typescript.parseJsonConfigFileContent(config, host, folder, {}, tsconfig);
  const { paths, baseUrl, pathsBasePath } = parsed.options;
  const base = baseUrl ?? String(pathsBasePath);

  const entries = Object.entries(paths ?? {}).map(([alias, targets]) => {
    return [alias, targets.map((target) => path.resolve(base, target))];
  });

  return paths && Object.fromEntries(entries);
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
