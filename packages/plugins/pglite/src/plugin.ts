import type { Extension, Extensions, PGlite } from "@electric-sql/pglite";
import { definePlugin } from "@ts-safeql/plugin-utils";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import postgres, { type Sql } from "postgres";
import { PGliteSocket } from "./pglite-socket";

export type PGlitePluginConfig = {
  /**
   * Packages of extensions that don't come with `@electric-sql/pglite`, such as
   * `"@electric-sql/pglite-pgvector"`. The ones it comes with need no configuration.
   */
  extensions?: string[];
};

export default definePlugin<PGlitePluginConfig>({
  name: "pglite",
  package: "@ts-safeql/plugin-pglite",
  setup: ({ extensions: packages = [] }) => ({
    createShadowDatabase: {
      cacheKey: `pglite:${packages.join()}`,
      handler: ({ projectDir }) => openDatabase(projectDir, packages),
    },
  }),
});

const require = createRequire(import.meta.url);

function listBundledExtensions(): string[] {
  const directory = path.join(path.dirname(require.resolve("@electric-sql/pglite")), "contrib");
  const files = fs.readdirSync(directory).filter((file) => file.endsWith(".cjs"));
  return files.map((file) => path.join(directory, file));
}

function loadExtensions(load: NodeJS.Require, modules: readonly string[]): Extensions {
  const exported = modules.flatMap((module) => Object.entries<unknown>(load(module)));
  return Object.fromEntries(exported.filter(isExtensionEntry));
}

function isExtensionEntry(entry: [string, unknown]): entry is [string, Extension] {
  const [, value] = entry;
  return typeof value === "object" && value !== null && "setup" in value;
}

async function openDatabase(projectDir: string, packages: readonly string[]): Promise<Sql> {
  const { PGlite } = await import("@electric-sql/pglite");
  const projectRequire = createRequire(path.resolve(projectDir, "package.json"));

  const extensions = {
    ...loadExtensions(require, listBundledExtensions()),
    ...loadExtensions(projectRequire, packages),
  };

  const database = await PGlite.create({ extensions });

  const options = {
    socket: () => new PGliteSocket(database),
    max: 1,
    fetch_types: false,
    onnotice: () => {},
  };

  return closeWithClient(postgres(options), database);
}

function closeWithClient(sql: Sql, database: PGlite): Sql {
  const endClient = sql.end;

  let ending: Promise<void> | undefined;

  const endBoth: Sql["end"] = async (options) => {
    await endClient(options);
    await database.close();
  };

  const end: Sql["end"] = (options) => (ending ??= endBoth(options));
  return Object.assign(sql, { end });
}
