import {
  ast,
  type PluginTypeFacts,
  type QuerySourceMapEntry,
  type ResolvedQuery,
  type ResolveQueryContext,
  type StatementKind,
} from "@ts-safeql/plugin-utils";
import type { TSESTree } from "@typescript-eslint/utils";

type SourceMapParams = {
  node: TSESTree.CallExpression;
  argument: TSESTree.Node;
  source: string;
  text: string;
};

export class TypeormQueryReader {
  constructor(private readonly types: PluginTypeFacts) {}

  resolveCall({ node, unstable_typescript }: ResolveQueryContext): ResolvedQuery | "skip" {
    const [argument, values] = node.arguments;

    if (unstable_typescript === null || !argument || !this.isMethod(node.callee, "query")) {
      return "skip";
    }

    const text = this.types.getStaticValue(argument);

    if (typeof text !== "string") {
      return "skip";
    }

    const source = unstable_typescript.tsNode.getSourceFile().text;

    return {
      kind: "sql",
      text,
      sourcemaps: [buildSourceMap({ node, argument, source, text })],
      values: readValues(values),
      transform: toResult,
    };
  }

  private isMethod(node: TSESTree.Node, name: string): boolean {
    return (
      isMember(node, name) &&
      this.types.isImportedFrom({ node: node.property, moduleName: "typeorm" })
    );
  }
}

function isMember(node: TSESTree.Node, name: string): node is TSESTree.MemberExpression {
  return (
    node.type === "MemberExpression" &&
    !node.computed &&
    node.property.type === "Identifier" &&
    node.property.name === name
  );
}

function buildSourceMap({ node, argument, source, text }: SourceMapParams): QuerySourceMapEntry {
  const [nodeStart] = node.range;
  const [start, end] = argument.range;
  const isWrittenAsRun = source.slice(start + 1, end - 1) === text;

  return isWrittenAsRun
    ? {
        generated: { start: 0, end: 0, text: "" },
        original: { start: 0, end: start - nodeStart, text: source.slice(nodeStart, start) },
      }
    : {
        generated: { start: 0, end: text.length, text },
        original: {
          start: start - nodeStart,
          end: end - nodeStart,
          text: source.slice(start, end),
        },
      };
}

function readValues(
  argument: TSESTree.CallExpressionArgument | undefined,
): TSESTree.Expression[] | undefined {
  if (argument === undefined) {
    return [];
  }

  const values = ast.estree.unwrap(argument);

  if (values.type !== "ArrayExpression") {
    return undefined;
  }

  const { elements } = values;
  return elements.every(isExpression) ? elements : undefined;
}

function isExpression(
  element: TSESTree.Expression | TSESTree.SpreadElement | null,
): element is TSESTree.Expression {
  return element !== null && element.type !== "SpreadElement";
}

function toResult(statement: StatementKind): string {
  switch (statement) {
    case "update":
    case "delete":
      return "[{type}[], number]";
    case "select":
    case "insert":
    case "merge":
    case "command":
      return "{type}[]";
  }
}
