import type { TSESTree } from "@typescript-eslint/utils";
import {
  ast,
  definePlugin,
  quoteIdentifier,
  quoteLiteral,
  type PluginTypeFacts,
  type SqlParts,
} from "@ts-safeql/plugin-utils";
import { createZodAnnotator } from "@ts-safeql/zod-annotator";

const checkTypeSchema = createZodAnnotator({ schemaArgIndex: 0 });
const checkPreparedSchema = createZodAnnotator({ schemaArgIndex: 1 });
const checkAliasSchema = createZodAnnotator({ schemaResultProperty: "parser" });

const TYPE_CAST_MAP: Record<string, string> = {
  json: "$N::json",
  jsonb: "$N::jsonb",
  binary: "$N::bytea",
  date: "$N::date",
  timestamp: "$N::timestamptz",
  interval: "$N::interval",
  uuid: "$N::uuid",
};

const TEMPLATE_METHODS = ["fragment", "unsafe", "type", "typeAlias", "prepared"];

const COMPOSED_TOKEN_FIELDS = [
  ["type", "sql", "values"],
  ["type", "operator", "members"],
  ["type", "glue", "members"],
  ["type", "names"],
  ["type", "memberType", "values"],
  ["type", "columnTypes", "tuples"],
];

export default definePlugin({
  name: "slonik",
  package: "@ts-safeql/plugin-slonik",
  setup() {
    return {
      connectionDefaults: {
        enforceType: "suggest",
        overrides: {
          types: {
            int8: "bigint",
            numeric: "number",
            date: { parameter: "DateSqlToken", return: "string" },
            timestamp: { parameter: "TimestampSqlToken", return: "number" },
            timestamptz: { parameter: "TimestampSqlToken", return: "number" },
            interval: { parameter: "IntervalSqlToken", return: "number" },
            json: { parameter: "JsonSqlToken", return: "any" },
            jsonb: { parameter: "JsonBinarySqlToken", return: "any" },
            uuid: { parameter: "UuidSqlToken", return: "string" },
            bytea: { parameter: "BinarySqlToken", return: "any" },
            point: "any",
            circle: "any",
            int4range: "any",
            int8range: "any",
            numrange: "any",
            daterange: "any",
            tsrange: "any",
            tstzrange: "any",
            "enum[]": "string",
          },
        },
      },
      checksChoices: true,
      onTarget: ({ node, context }) => {
        const builder = new SlonikExpressionSqlBuilder(context.types);

        if (!builder.isSlonikMethod(node.tag)) {
          return undefined;
        }

        switch (ast.estree.getMethodName({ node: node.tag })) {
          case "fragment":
            return false;
          case "unsafe":
            return { skipTypeAnnotations: true };
          case "typeAlias":
            return { typeCheck: checkAliasSchema };
          case "type":
            return { typeCheck: checkTypeSchema };
          case "prepared":
            return { typeCheck: checkPreparedSchema };
          default:
            return undefined;
        }
      },
      onExpression: ({ node, context }) => {
        const builder = new SlonikExpressionSqlBuilder(context.types);
        const sql = builder.buildExpressionSql(node);
        const source = context.readsTemplates ? builder.findSource(node) : undefined;

        if (typeof sql !== "string" && source === undefined) {
          return sql;
        }

        const { values, plainValues } = builder;
        return { sql: sql || "", values, plainValues, ...source };
      },
    };
  },
});

type SqlSource = { template: TSESTree.TemplateLiteral } | { parts: SqlParts };

type Argument = TSESTree.CallExpressionArgument | undefined;

class SlonikExpressionSqlBuilder {
  readonly values: TSESTree.Expression[] = [];
  readonly plainValues: TSESTree.Expression[] = [];
  private readonly openExpressions = new Set<TSESTree.Expression>();

  constructor(private readonly types: PluginTypeFacts) {}

  buildExpressionSql(node: TSESTree.Expression): string | false | undefined {
    const expression = ast.estree.unwrap(node);

    if (this.openExpressions.has(expression)) {
      return undefined;
    }

    this.openExpressions.add(expression);
    const sql = this.buildKnownSql(expression);
    this.openExpressions.delete(expression);

    return sql === undefined && this.isComposedToken(node) ? false : sql;
  }

  findSource(node: TSESTree.Expression): SqlSource | undefined {
    const expression = this.resolveConstant(node);

    if (this.isSlonikTemplate(expression, TEMPLATE_METHODS)) {
      return { template: expression.quasi };
    }

    const parts = expression.type === "CallExpression" ? this.findParts(expression) : undefined;
    return parts && { parts };
  }

  private resolveConstant(node: TSESTree.Expression): TSESTree.Expression {
    const seen = new Set<TSESTree.Expression>();
    let expression = ast.estree.unwrap(node);

    while (expression.type === "Identifier" && !this.types.isReassignable(expression)) {
      const initializer = this.types.resolveInitializer(expression);

      if (initializer === null || seen.has(initializer)) {
        return expression;
      }

      seen.add(initializer);
      expression = ast.estree.unwrap(initializer);
    }

    return expression;
  }

  isSlonikMethod(node: TSESTree.Expression): boolean {
    const expression = ast.estree.unwrap(node);
    const method = expression.type === "CallExpression" ? expression.callee : expression;

    return (
      method.type === "MemberExpression" &&
      this.types.isImportedFrom({ node: method.property, moduleName: "@slonik/sql-tag" })
    );
  }

  private buildKnownSql(expression: TSESTree.Expression): string | false | undefined {
    switch (expression.type) {
      case "Identifier": {
        const initializer = this.types.resolveInitializer(expression);

        if (initializer === null) {
          return undefined;
        }

        const sql = this.buildExpressionSql(initializer);
        return sql !== undefined && this.types.isReassignable(expression) ? false : sql;
      }
      case "TaggedTemplateExpression":
        return this.isSlonikTemplate(expression, TEMPLATE_METHODS)
          ? this.buildTemplateSql(expression.quasi)
          : undefined;
      case "CallExpression":
        return this.buildCallSql(expression);
      default:
        return undefined;
    }
  }

  private isComposedToken(node: TSESTree.Expression): boolean {
    const names = this.types.listPropertyNames(node);

    return COMPOSED_TOKEN_FIELDS.some((fields) => {
      return fields.every((field) => names.includes(field));
    });
  }

  private buildTemplateSql(template: TSESTree.TemplateLiteral): string | false {
    const texts = new Map(template.expressions.map((node) => [node, this.buildValueSql(node)]));
    return ast.estree.resolveTemplateText(template, (node) => texts.get(node) ?? false);
  }

  private buildValueSql(node: TSESTree.Expression): string | false {
    return this.buildExpressionSql(node) ?? this.buildPlainValueSql(node);
  }

  private buildPlainValueSql(node: TSESTree.Expression): string {
    this.values.push(node);
    this.plainValues.push(node);
    return "$N";
  }

  private buildCallSql(node: TSESTree.CallExpression): string | false | undefined {
    const method = ast.estree.getMethodName({ node });

    if (method === undefined || !this.isSlonikMethod(node.callee)) {
      return undefined;
    }

    const [firstArg, secondArg] = node.arguments;
    const typeCast = TYPE_CAST_MAP[method];

    if (typeCast) {
      this.values.push(node);
      return typeCast;
    }

    switch (method) {
      case "array":
        this.values.push(node);
        return this.buildArraySql(secondArg);
      case "unnest":
        return this.buildUnnestSql(node, secondArg);
      case "identifier":
        return buildIdentifierSql(firstArg);
      case "literalValue":
        return buildLiteralValueSql(firstArg);
      case "and":
      case "or":
      case "list":
      case "join":
        return this.buildPartsSql(this.findParts(node));
      default:
        return undefined;
    }
  }

  private buildArraySql(arg: Argument): string | false {
    const memberType = ast.estree.getStringValue(arg);

    if (memberType !== undefined) {
      return `$N::${memberType}[]`;
    }

    return arg !== undefined && this.isSlonikTemplate(ast.estree.unwrap(arg), ["fragment"])
      ? "$N"
      : false;
  }

  private buildUnnestSql(node: TSESTree.Expression, columnTypes: Argument): string | false {
    if (columnTypes?.type !== "ArrayExpression") {
      return false;
    }

    const types = ast.estree.getStringLiterals({ nodes: columnTypes.elements });

    if (!types || types.length === 0) {
      return false;
    }

    this.values.push(...types.map(() => node));
    return `unnest(${types.map((type) => `$N::${type}[]`).join(", ")})`;
  }

  private buildPartsSql(parts: SqlParts | undefined): string | false {
    const texts = parts?.map((part) => {
      if (typeof part === "string") {
        return part;
      }

      return "condition" in part ? this.buildPartsSql(part.whenUnknown) : this.buildValueSql(part);
    });

    return texts === undefined || texts.includes(false) ? false : texts.join("");
  }

  private findParts(node: TSESTree.CallExpression): SqlParts | undefined {
    if (!this.isSlonikMethod(node.callee)) {
      return undefined;
    }

    const [list, glue] = node.arguments;

    switch (ast.estree.getMethodName({ node })) {
      case "and":
        return this.findBooleanParts(list, "AND");
      case "or":
        return this.findBooleanParts(list, "OR");
      case "list":
        return this.findJoinedParts(list, ", ");
      case "join":
        return isExpression(glue) && this.isComposedToken(glue)
          ? this.findJoinedParts(list, glue)
          : undefined;
      default:
        return undefined;
    }
  }

  private findJoinedParts(
    list: Argument,
    glue: string | TSESTree.Expression,
  ): SqlParts | undefined {
    const members = this.findMembers(list);

    return members?.length
      ? members.flatMap((member, index) => (index === 0 ? [member] : [glue, member]))
      : undefined;
  }

  private findBooleanParts(list: Argument, operator: "AND" | "OR"): SqlParts | undefined {
    const members = this.findMembers(list)?.filter((member) => !isAbsentMember(member));

    if (!members?.length || !members.map(findPresentMember).every(this.isCondition, this)) {
      return undefined;
    }

    const parts = members.flatMap((member, index) => {
      const condition = findPresentMember(member);
      const whenTrue = ["(", condition, ")"];

      const part = {
        condition: member,
        whenTrue,
        whenFalse: [operator === "AND" ? "TRUE" : "FALSE"],
        whenUnknown: operator === "AND" ? ["(", ...whenTrue, " OR TRUE)"] : whenTrue,
      };

      const isAlwaysPresent = condition === ast.estree.unwrap(member);
      const current = isAlwaysPresent ? whenTrue : [part];
      return index === 0 ? current : [` ${operator} `, ...current];
    });

    return members.length === 1 ? parts : ["(", ...parts, ")"];
  }

  private isCondition(node: TSESTree.Expression): boolean {
    return ["boolean", "true"].includes(this.types.getTypeText(node)) || this.isComposedToken(node);
  }

  private findMembers(arg: Argument): readonly TSESTree.Expression[] | undefined {
    const list = arg === undefined ? undefined : ast.estree.unwrap(arg);
    const array = list?.type === "Identifier" ? this.findUnchangedArray(list) : list;

    if (array?.type !== "ArrayExpression") {
      return undefined;
    }

    const members = array.elements.filter(isExpression);
    return members.length === array.elements.length ? members : undefined;
  }

  private findUnchangedArray(list: TSESTree.Identifier): TSESTree.Expression | undefined {
    const initializer = this.types.resolveInitializer(list);
    const declarator = initializer?.parent;

    if (
      initializer === null ||
      declarator?.type !== "VariableDeclarator" ||
      ast.estree.getRoot(declarator) !== ast.estree.getRoot(list) ||
      this.types.isReassignable(list)
    ) {
      return undefined;
    }

    const isUnchanged = ast.estree
      .listDescendants(findDeclaringBlock(declarator.parent))
      .filter((node) => node.type === "Identifier" && node.name === list.name)
      .every(({ parent }) => {
        return (
          parent === declarator ||
          (parent?.type === "CallExpression" && this.isSlonikMethod(parent.callee))
        );
      });

    return isUnchanged ? ast.estree.unwrap(initializer) : undefined;
  }

  private isSlonikTemplate(
    node: TSESTree.Node,
    methods: readonly string[],
  ): node is TSESTree.TaggedTemplateExpression {
    if (node.type !== "TaggedTemplateExpression") {
      return false;
    }

    const method = ast.estree.getMethodName({ node: node.tag });
    return method !== undefined && methods.includes(method) && this.isSlonikMethod(node.tag);
  }
}

function isExpression(
  node: TSESTree.Expression | TSESTree.SpreadElement | null | undefined,
): node is TSESTree.Expression {
  return node !== null && node !== undefined && node.type !== "SpreadElement";
}

function findDeclaringBlock({ parent }: TSESTree.VariableDeclaration): TSESTree.Node {
  return parent.type === "ExportNamedDeclaration" ? parent.parent : parent;
}

function isAbsentMember(node: TSESTree.Expression): boolean {
  return node.type === "Literal"
    ? node.value === false || node.value === null
    : node.type === "Identifier" && node.name === "undefined";
}

function findPresentMember(node: TSESTree.Expression): TSESTree.Expression {
  const member = ast.estree.unwrap(node);

  if (member.type === "LogicalExpression" && member.operator === "&&") {
    return findPresentMember(member.right);
  }

  if (member.type !== "ConditionalExpression") {
    return member;
  }

  const branches = [member.consequent, member.alternate].filter((branch) => {
    return !isAbsentMember(branch);
  });

  const [branch] = branches;
  return branches.length === 1 ? findPresentMember(branch) : member;
}

function buildIdentifierSql(arg: Argument): string | false {
  if (arg?.type !== "ArrayExpression") {
    return false;
  }

  const parts = ast.estree.getStringLiterals({ nodes: arg.elements });
  return parts && parts.length > 0 ? parts.map(quoteIdentifier).join(".") : false;
}

function buildLiteralValueSql(arg: Argument): string | false {
  const value = ast.estree.getStringValue(arg);
  return value === undefined ? false : quoteLiteral(value);
}
