import type { TSESTree } from "@typescript-eslint/utils";
import { ast, type PluginTypeFacts } from "@ts-safeql/plugin-utils";
import { IdentifierIndex } from "./identifier-index";

type SqlTagUse = "run" | "fragment" | "argument" | "unknown";

const methodUses = new Map<string | undefined, SqlTagUse>([
  ["execute", "run"],
  ["compile", "run"],
  ["as", "fragment"],
  ["toOperationNode", "fragment"],
]);

const leadingComments = /^(\s|--.*\n|\/\*[^]*?\*\/)*/;

const queryStart = /^(select|insert|update|delete|with|merge|values)\b/i;

export class SqlTagUseFinder {
  private readonly types: PluginTypeFacts;

  constructor(types: PluginTypeFacts) {
    this.types = types;
  }

  isQuery(tag: TSESTree.TaggedTemplateExpression): boolean {
    const use = this.findUse(tag);

    if (use === "unknown") {
      const [head] = tag.quasi.quasis;
      return queryStart.test(head.value.raw.replace(leadingComments, ""));
    }

    return use === "run";
  }

  private findUse(expression: TSESTree.Expression): SqlTagUse {
    const { parent } = expression;

    switch (parent?.type) {
      case "MemberExpression":
        return methodUses.get(ast.estree.getMethodName({ node: parent })) ?? this.findUse(parent);
      case "CallExpression":
        return parent.callee === expression ? this.findUse(parent) : "argument";
      case "ChainExpression":
      case "TSAsExpression":
      case "TSNonNullExpression":
      case "TSSatisfiesExpression":
        return this.findUse(parent);
      case "TemplateLiteral":
        return "fragment";
      case "VariableDeclarator":
        return this.findVariableUse(parent);
      default:
        return "unknown";
    }
  }

  private findVariableUse(variable: TSESTree.VariableDeclarator): SqlTagUse {
    const uses = this.listReferences(variable).map((reference) => this.findUse(reference));

    if (uses.includes("run")) {
      return "run";
    }

    const isExported = variable.parent.parent.type === "ExportNamedDeclaration";
    const isFragment = !isExported && uses.length > 0 && uses.every((use) => use === "fragment");

    return isFragment ? "fragment" : "unknown";
  }

  private listReferences(variable: TSESTree.VariableDeclarator): TSESTree.Identifier[] {
    const { id } = variable;

    if (id.type !== "Identifier") {
      return [];
    }

    return IdentifierIndex.get(variable)
      .listWithin(variable.parent.parent, id.name)
      .filter((identifier) => identifier !== id)
      .filter((identifier) => this.types.listDeclarations(identifier).includes(variable));
  }
}
