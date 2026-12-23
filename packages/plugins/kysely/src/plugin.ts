import type { TSESTree } from "@typescript-eslint/utils";
import {
  definePlugin,
  type PluginProjectFacts,
  type ResolvedQuery,
  type ResolveQueryContext,
  type SafeQLPlugin,
} from "@ts-safeql/plugin-utils";
import { KyselyBuilderResolver } from "./builder-resolver";
import { KyselyExpressionSqlBuilder } from "./expression-sql";
import { isKyselyTag } from "./kysely-tag";
import { runMigrations } from "./migrate";

type KyselyPluginConfig = {
  builder?: boolean;
};

const fragmentMarkerMethods = new Set(["as", "toOperationNode"]);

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

  if (program === null) {
    return "skip";
  }

  const { checker, tsNode } = program;
  return new KyselyBuilderResolver(checker, tsNode.getSourceFile()).resolve(tsNode);
}

const onTarget: NonNullable<SafeQLPlugin["onTarget"]> = ({ node, context }) => {
  if (!isKyselyTag(node.tag, context.types)) {
    return undefined;
  }

  if (isFragmentUsage(node)) {
    return false;
  }

  return {};
};

const onExpression: NonNullable<SafeQLPlugin["onExpression"]> = ({ node, context }) => {
  return new KyselyExpressionSqlBuilder(context.types).buildExpressionSQL(node);
};

function isFragmentUsage(node: TSESTree.TaggedTemplateExpression): boolean {
  if (node.parent.type === "TemplateLiteral") {
    return true;
  }

  let current: TSESTree.Node = node;

  while (current.parent !== undefined && isChainParent(current.parent, current)) {
    if (current.parent.type === "MemberExpression" && isFragmentMarker(current.parent)) {
      return true;
    }

    current = current.parent;
  }

  const { parent } = current;
  return parent?.type === "CallExpression" && parent.arguments.some((arg) => arg === current);
}

function isFragmentMarker(member: TSESTree.MemberExpression): boolean {
  return (
    !member.computed &&
    member.property.type === "Identifier" &&
    fragmentMarkerMethods.has(member.property.name)
  );
}

function isChainParent(parent: TSESTree.Node, child: TSESTree.Node): boolean {
  switch (parent.type) {
    case "MemberExpression":
      return parent.object === child;
    case "CallExpression":
      return parent.callee === child;
    case "AwaitExpression":
      return parent.argument === child;
    case "ChainExpression":
    case "TSAsExpression":
    case "TSNonNullExpression":
      return parent.expression === child;
    default:
      return false;
  }
}
