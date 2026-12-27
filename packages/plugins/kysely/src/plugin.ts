import {
  definePlugin,
  type ExpressionContext,
  type PluginProjectFacts,
  type PluginTypeFacts,
  type ResolvedQuery,
  type ResolveQueryContext,
  type SafeQLPlugin,
  type TargetMatch,
  typescript,
} from "@ts-safeql/plugin-utils";
import type { TSESTree } from "@typescript-eslint/utils";
import type { CamelCasePluginOptions, KyselyPlugin } from "kysely";
import { KyselyBuilderResolver } from "./builder-resolver";
import { kyselyRuntime } from "./builder-runtime";
import { CamelCaseNames } from "./camel-case-names";
import { isKyselyTag } from "./kysely-tag";
import { runMigrations } from "./migrate";
import { BoundValue, SqlFragmentReader } from "./sql-fragment-reader";
import { SqlTagUseFinder } from "./sql-tag-use";

type KyselyPluginConfig = {
  builder?: boolean;
  /**
   * Set it when your database is created with Kysely's `CamelCasePlugin`: `true`, or the options
   * you give to that plugin.
   */
  camelCase?: boolean | CamelCasePluginOptions;
};

type MatchTargetParams = {
  node: TSESTree.TaggedTemplateExpression;
  types: PluginTypeFacts;
  camelCase: CamelCaseNames | undefined;
};

type CompileExpressionParams = {
  node: TSESTree.Expression;
  context: ExpressionContext;
  plugins: KyselyPlugin[];
};

export default definePlugin({
  name: "kysely",
  package: "@ts-safeql/plugin-kysely",
  setup(config: KyselyPluginConfig = {}) {
    const camelCase = createCamelCaseNames(config.camelCase);
    const plugins = camelCase ? [camelCase] : [];

    const hooks: Omit<SafeQLPlugin, "name"> = {
      connectionDefaults: buildConnectionDefaults,
      onTarget: ({ node, context }) => matchTarget({ node, types: context.types, camelCase }),
      onExpression: ({ node, context }) => compileExpression({ node, context, plugins }),
      migrate: (context) => runMigrations(context, plugins),
    };

    if (config.builder !== true) {
      return hooks;
    }

    return {
      ...hooks,
      queryNodeKinds: [
        { kind: "CallExpression", callee: { property: { nameIn: terminalBuilderMethods } } },
      ],
      resolveQuery: (context) => resolveBuilderQuery(context, camelCase),
    };
  },
});

function createCamelCaseNames(option: KyselyPluginConfig["camelCase"]): CamelCaseNames | undefined {
  return option ? new CamelCaseNames(option === true ? {} : option) : undefined;
}

function buildConnectionDefaults(project: PluginProjectFacts) {
  const usesPg = project.listImportedNames("kysely").includes("PostgresDialect");
  return usesPg ? { overrides: { types: PG_TYPES } } : {};
}

const ARRAYS_PG_DOES_NOT_PARSE = `
  bit varbit name citext xml hstore ltree tsvector tsquery jsonpath macaddr8
  box circle line lseg path polygon
  int4range int8range daterange tsrange tstzrange
  int4multirange int8multirange nummultirange datemultirange tsmultirange tstzmultirange
`;

const PG_TYPES = {
  ...Object.fromEntries(
    ARRAYS_PG_DOES_NOT_PARSE.trim()
      .split(/\s+/)
      .map((name) => [`_${name}`, { parameter: "string[]", return: "string" }]),
  ),
  "enum[]": "string",
  _numeric: { parameter: "string[]", return: "number[]" },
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

function resolveBuilderQuery(
  context: ResolveQueryContext,
  camelCase: CamelCaseNames | undefined,
): ResolvedQuery | "skip" {
  const program = context.unstable_typescript;

  if (program === null || (!camelCase && importsCamelCasePlugin(context.project))) {
    return "skip";
  }

  const { checker, tsNode } = program;

  return new KyselyBuilderResolver({
    checker,
    sourceFile: tsNode.getSourceFile(),
    camelCase,
  }).resolve(tsNode);
}

function importsCamelCasePlugin(project: PluginProjectFacts | undefined): boolean {
  return project?.listImportedNames("kysely").includes("CamelCasePlugin") ?? false;
}

function matchTarget({
  node,
  types,
  camelCase,
}: MatchTargetParams): TargetMatch | false | undefined {
  if (!isKyselyTag(node.tag, types)) {
    return undefined;
  }

  if (!new SqlTagUseFinder(types).isQuery(node)) {
    return false;
  }

  return camelCase ? { renameFields: (row) => camelCase.renameFields(row) } : {};
}

function compileExpression({ node, context, plugins }: CompileExpressionParams) {
  const program = context.unstable_typescript;

  if (program === null || !typescript.isExpression(program.tsNode)) {
    return false;
  }

  const value = new SqlFragmentReader(program.checker).read(program.tsNode);

  if (value instanceof BoundValue) {
    return undefined;
  }

  const fragment = kyselyRuntime.compileFragment(value, plugins);

  if (fragment === undefined) {
    return false;
  }

  const values = fragment.parameters.map((parameter) => {
    const isWrittenHere =
      parameter instanceof BoundValue &&
      typescript.findAncestor(parameter.node, (parent) => parent === program.tsNode) !== undefined;

    return (isWrittenHere ? program.findExpression?.(parameter.node) : null) ?? node;
  });

  return { sql: fragment.sql, values, canReplaceValues: true };
}
