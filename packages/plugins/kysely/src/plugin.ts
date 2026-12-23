import {
  definePlugin,
  type PluginProjectFacts,
  type ResolvedQuery,
  type ResolveQueryContext,
  type SafeQLPlugin,
  typescript,
} from "@ts-safeql/plugin-utils";
import { KyselyBuilderResolver } from "./builder-resolver";
import { kyselyRuntime } from "./builder-runtime";
import { isKyselyTag } from "./kysely-tag";
import { runMigrations } from "./migrate";
import { BOUND_PARAM_STUB, SqlFragmentReader } from "./sql-fragment-reader";
import { SqlTagUseFinder } from "./sql-tag-use";

type KyselyPluginConfig = {
  builder?: boolean;
};

export default definePlugin({
  name: "kysely",
  package: "@ts-safeql/plugin-kysely",
  setup(config: KyselyPluginConfig = {}) {
    const hooks = {
      connectionDefaults: buildConnectionDefaults,
      onTarget,
      onExpression,
      migrate: runMigrations,
    };

    if (config.builder !== true) {
      return hooks;
    }

    return {
      ...hooks,
      queryNodeKinds: [
        { kind: "CallExpression", callee: { property: { nameIn: terminalBuilderMethods } } },
      ],
      resolveQuery: resolveBuilderQuery,
    };
  },
});

function buildConnectionDefaults(project: PluginProjectFacts) {
  const usesPg = project.listImportedNames("kysely").includes("PostgresDialect");
  return usesPg ? { overrides: { types: PG_TYPES } } : {};
}

const PG_TYPES = {
  "enum[]": "string",
  _numeric: { parameter: "string", return: "number[]" },
  point: { parameter: "string", return: "{ x: number; y: number }" },
  circle: { parameter: "string", return: "{ x: number; y: number; radius: number }" },
  interval: {
    parameter: "IPostgresInterval",
    return: `{ years?: number; months?: number; days?: number; hours?: number; minutes?: number; seconds?: number; milliseconds?: number }`,
  },
};

const terminalBuilderMethods = [
  "execute",
  "executeTakeFirst",
  "executeTakeFirstOrThrow",
  "compile",
  "stream",
];

function resolveBuilderQuery(context: ResolveQueryContext): ResolvedQuery | "skip" {
  const program = context.unstable_typescript;

  if (program === null || importsCamelCasePlugin(context.project)) {
    return "skip";
  }

  const { checker, tsNode } = program;
  return new KyselyBuilderResolver(checker, tsNode.getSourceFile()).resolve(tsNode);
}

function importsCamelCasePlugin(project: PluginProjectFacts | undefined): boolean {
  return project?.listImportedNames("kysely").includes("CamelCasePlugin") ?? false;
}

const onTarget: NonNullable<SafeQLPlugin["onTarget"]> = ({ node, context }) => {
  if (!isKyselyTag(node.tag, context.types)) {
    return undefined;
  }

  return new SqlTagUseFinder(context.types).isQuery(node) ? {} : false;
};

const onExpression: NonNullable<SafeQLPlugin["onExpression"]> = ({ context }) => {
  const program = context.unstable_typescript;

  if (program === null || !typescript.isExpression(program.tsNode)) {
    return false;
  }

  const value = new SqlFragmentReader(program.checker).read(program.tsNode);
  return value === BOUND_PARAM_STUB ? undefined : (kyselyRuntime.compileFragment(value) ?? false);
};
