import type { TSESTree } from "@typescript-eslint/utils";
import {
  ast,
  type PluginTypeFacts,
  quoteIdentifier,
  quoteIdentifierPath,
  quoteLiteral,
  type StaticValue,
  type Unresolved,
} from "@ts-safeql/plugin-utils";
import { isKyselyTag } from "./kysely-tag";

export class KyselyExpressionSqlBuilder {
  private readonly types: PluginTypeFacts;
  private readonly openInitializers = new Set<TSESTree.Expression>();

  constructor(types: PluginTypeFacts) {
    this.types = types;
  }

  buildExpressionSQL(node: TSESTree.Expression): string | false | undefined {
    const sql = this.buildKyselySQL(ast.estree.unwrap(node));

    if (sql !== undefined) {
      return sql;
    }

    return this.types.listPropertyNames(node).includes("toOperationNode") ? false : undefined;
  }

  private buildKyselySQL(expression: TSESTree.Expression): string | false | undefined {
    if (expression.type === "TaggedTemplateExpression" && isKyselyTag(expression.tag, this.types)) {
      return this.buildTemplateSQL(expression.quasi);
    }

    if (expression.type === "Identifier") {
      return this.buildVariableSQL(expression);
    }

    if (expression.type !== "CallExpression" || !isKyselyTag(expression.callee, this.types)) {
      return undefined;
    }

    return this.buildHelperSQL(expression);
  }

  private buildVariableSQL(identifier: TSESTree.Identifier): string | false | undefined {
    const initializer = this.types.resolveInitializer(identifier);

    if (!initializer || this.openInitializers.has(initializer)) {
      return undefined;
    }

    this.openInitializers.add(initializer);
    const sql = this.buildExpressionSQL(initializer);
    this.openInitializers.delete(initializer);

    return sql;
  }

  private buildHelperSQL(call: TSESTree.CallExpression): string | false | undefined {
    const args = call.arguments;
    const [firstArg] = args;

    switch (ast.estree.getMethodName({ node: call })) {
      case "val":
      case "value":
        return "$N";

      case "ref":
      case "table": {
        const value = this.readStaticValue(firstArg);
        return typeof value === "string" ? quoteIdentifierPath(value) : false;
      }

      case "id": {
        const parts = args.map((arg) => this.readStaticValue(arg));

        if (parts.length === 0 || !parts.every((part) => typeof part === "string")) {
          return false;
        }

        return parts.map(quoteIdentifier).join(".");
      }

      case "lit":
      case "literal":
        return formatLiteral(this.readStaticValue(firstArg));

      case "raw": {
        const value = this.readStaticValue(firstArg);
        return typeof value === "string" ? value : false;
      }

      case "join":
        return this.buildJoinSQL(call);

      case undefined:
        return false;

      default:
        return undefined;
    }
  }

  private buildJoinSQL(call: TSESTree.CallExpression): string | false {
    const [valuesArg, separatorArg] = call.arguments;
    const values = this.readStaticValue(valuesArg);

    if (!Array.isArray(values)) {
      return false;
    }

    const separator = this.buildJoinSeparator(separatorArg);

    if (separator === false) {
      return false;
    }

    return values.map(() => "$N").join(separator);
  }

  private buildJoinSeparator(arg: TSESTree.CallExpressionArgument | undefined): string | false {
    if (arg === undefined) {
      return ", ";
    }

    const expression = ast.estree.unwrap(arg);

    if (expression.type === "TaggedTemplateExpression" && isKyselyTag(expression.tag, this.types)) {
      return this.buildTemplateSQL(expression.quasi);
    }

    return false;
  }

  private buildTemplateSQL(template: TSESTree.TemplateLiteral): string | false {
    return ast.estree.resolveTemplateText(template, (expression) => {
      return this.buildExpressionSQL(expression) ?? "$N";
    });
  }

  private readStaticValue(
    node: TSESTree.CallExpressionArgument | undefined,
  ): StaticValue | Unresolved {
    if (node === undefined || node.type === "SpreadElement") {
      return { unresolved: true };
    }

    return this.types.getStaticValue(node);
  }
}

function formatLiteral(value: StaticValue | Unresolved): string | false {
  if (typeof value === "string") {
    return quoteLiteral(value);
  }

  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }

  if (value === null) {
    return "null";
  }

  return false;
}
