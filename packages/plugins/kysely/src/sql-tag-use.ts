import type { TSESTree } from "@typescript-eslint/utils";
import { ast, type PluginTypeFacts } from "@ts-safeql/plugin-utils";
import { IdentifierIndex } from "./identifier-index";

type SqlTagUse = "run" | "fragment" | TSESTree.VariableDeclarator | undefined;

const methodUses = new Map<string | undefined, "run" | "fragment">([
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
    const use = findUse(tag);

    if (use === "fragment") {
      return false;
    }

    return use === "run" || (use && this.isRunLater(use)) || startsLikeQuery(tag);
  }

  private isRunLater(variable: TSESTree.VariableDeclarator): boolean {
    const variables = new Set([variable]);

    for (const current of variables) {
      const uses = this.listReferences(current).map((reference) => findUse(reference));

      if (uses.includes("run")) {
        return true;
      }

      for (const use of uses.filter((use) => typeof use === "object")) {
        variables.add(use);
      }
    }

    return false;
  }

  private listReferences(variable: TSESTree.VariableDeclarator): TSESTree.Identifier[] {
    const { id } = variable;

    if (id.type !== "Identifier") {
      return [];
    }

    return IdentifierIndex.get(variable)
      .listWithin(findBlock(variable), id.name)
      .filter((identifier) => identifier !== id)
      .filter((identifier) => this.types.listDeclarations(identifier).includes(variable));
  }
}

function findUse(node: TSESTree.Node): SqlTagUse {
  const { parent } = node;

  if (!parent) {
    return undefined;
  }

  switch (parent.type) {
    case "MemberExpression":
      return methodUses.get(ast.estree.getMethodName({ node: parent })) ?? findUse(parent);
    case "CallExpression":
      return parent.callee === node ? findUse(parent) : "fragment";
    case "TemplateLiteral":
      return "fragment";
    case "ConditionalExpression": {
      const use = findUse(parent);
      return use === "fragment" ? undefined : use;
    }
    case "VariableDeclarator":
      return parent.init === node ? parent : undefined;
    default:
      return ast.estree.unwrap(parent) === parent ? undefined : findUse(parent);
  }
}

function startsLikeQuery(tag: TSESTree.TaggedTemplateExpression): boolean {
  const [head] = tag.quasi.quasis;
  return queryStart.test(head.value.raw.replace(leadingComments, ""));
}

function isExported(variable: TSESTree.VariableDeclarator): boolean {
  return variable.parent.parent.type === "ExportNamedDeclaration";
}

function findBlock(variable: TSESTree.VariableDeclarator): TSESTree.Node {
  const { parent } = variable.parent;
  return isExported(variable) ? (parent.parent ?? parent) : parent;
}
