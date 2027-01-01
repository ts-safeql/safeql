import ts from "typescript";
import { addModule } from "../platform/load-module";

interface Library {
  readonly types: () => Promise<{ readonly default: TypeFiles }>;
  readonly plugin?: {
    readonly package: string;
    readonly config?: Record<string, unknown>;
    readonly configToRunCode?: Record<string, unknown>;
    readonly load: () => Promise<unknown>;
  };
}

export type TypeFiles = Readonly<Record<string, string>>;

const libraries: Record<string, Library> = {
  kysely: {
    types: () => import("virtual:package-types/kysely"),
    plugin: {
      package: "@ts-safeql/plugin-kysely",
      config: { builder: true },
      load: () => import("@ts-safeql/plugin-kysely"),
    },
  },
  postgres: {
    types: () => import("virtual:package-types/postgres"),
    plugin: {
      package: "@ts-safeql/plugin-postgres-js",
      load: () => import("@ts-safeql/plugin-postgres-js"),
    },
  },
  slonik: {
    types: () => import("virtual:package-types/slonik"),
    plugin: {
      package: "@ts-safeql/plugin-slonik",
      load: () => import("@ts-safeql/plugin-slonik"),
    },
  },
  typeorm: {
    types: () => import("virtual:package-types/typeorm"),
    plugin: {
      package: "@ts-safeql/plugin-typeorm",
      configToRunCode: { dataSource: "query.ts" },
      load: () => import("@ts-safeql/plugin-typeorm"),
    },
  },
  zod: {
    types: () => import("virtual:package-types/zod"),
  },
};

/** Loads the types and the SafeQL plugin of each library that the code imports. */
export async function loadLibraries(code: string): Promise<TypeFiles> {
  const files = await Promise.all(
    listLibraries(code).map(async ({ types, plugin }) => {
      if (plugin) {
        addModule(plugin.package, await plugin.load());
      }

      return (await types()).default;
    }),
  );

  return Object.assign({}, ...files);
}

/** Sets SafeQL up as a project with these libraries does. The URL is only a name in the page. */
export function buildConnection(code: string, databaseUrl: string, { canRunCode = true } = {}) {
  const plugins = listLibraries(code).flatMap(({ plugin }) => {
    if (!plugin) return [];
    const config = { ...plugin.config, ...(canRunCode && plugin.configToRunCode) };
    return [{ package: plugin.package, config }];
  });

  return plugins.length > 0 ? { databaseUrl, plugins } : { databaseUrl, targets: [{ tag: "sql" }] };
}

export function listLibraryNames(code: string): string[] {
  const imports = ts.preProcessFile(code).importedFiles.map(({ fileName }) => fileName);
  return Object.keys(libraries).filter((name) =>
    imports.some((from) => from === name || from.startsWith(`${name}/`)),
  );
}

function listLibraries(code: string): Library[] {
  return listLibraryNames(code).map((name) => libraries[name]);
}
