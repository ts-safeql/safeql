import type {
  PluginTypeFacts,
  QuerySourceMapEntry,
  ResolvedQuery,
  ResolveQueryContext,
  StatementKind,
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
    const [argument] = node.arguments;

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
