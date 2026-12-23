import type { TSESTree } from "@typescript-eslint/utils";
import {
  ast,
  definePlugin,
  quoteIdentifier,
  quoteLiteral,
  type PluginTypeFacts,
} from "@ts-safeql/plugin-utils";
import { createZodAnnotator } from "@ts-safeql/zod-annotator";

const checkTypeSchema = createZodAnnotator({ schemaArgIndex: 0 });
const checkPreparedSchema = createZodAnnotator({ schemaArgIndex: 1 });

const TYPE_CAST_MAP: Record<string, string> = {
  json: "$N::json",
  jsonb: "$N::jsonb",
  binary: "$N::bytea",
  date: "$N::date",
  timestamp: "$N::timestamptz",
  interval: "$N::interval",
  uuid: "$N::uuid",
};

const TEMPLATE_METHODS = new Set(["fragment", "unsafe", "type", "typeAlias", "prepared"]);

const COMPOSED_TOKEN =
  /\b(Array|BooleanExpression|Fragment|Identifier|List|Query|Unnest)?SqlToken\b|\bValueExpression\b/;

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
      onTarget: ({ node, context }) => {
        const builder = new SlonikExpressionSqlBuilder(context.types);

        if (!builder.isSlonikMethod(node.tag)) {
          return undefined;
        }

        switch (ast.estree.getMethodName({ node: node.tag })) {
          case "fragment":
            return false;
          case "unsafe":
          case "typeAlias":
            return { skipTypeAnnotations: true };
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

        return typeof sql === "string"
          ? { sql, values: builder.values, plainValues: builder.plainValues }
          : sql;
      },
    };
  },
});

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

  isSlonikMethod(node: TSESTree.Expression): boolean {
    const root = ast.estree.getRootIdentifier({ node });
    return root !== undefined && this.types.isImportedFrom({ node: root, moduleName: "slonik" });
  }

  private buildKnownSql(expression: TSESTree.Expression): string | false | undefined {
    switch (expression.type) {
      case "Identifier": {
        const initializer = this.types.resolveInitializer(expression);

        if (initializer === null) {
          return undefined;
        }

        const sql = this.buildExpressionSql(initializer);
        const isToken = ast.estree.unwrap(initializer).type === "CallExpression";

        return typeof sql === "string" && isToken && this.types.isReassignable(expression)
          ? false
          : sql;
      }
      case "TaggedTemplateExpression":
        return this.isSlonikTemplate(expression)
          ? ast.estree.resolveTemplateText(expression.quasi, (node) => this.buildValueSql(node))
          : undefined;
      case "CallExpression":
        return this.buildCallSql(expression);
      default:
        return undefined;
    }
  }

  private isComposedToken(node: TSESTree.Expression): boolean {
    const typeText = this.types.getTypeText(node);

    return (
      COMPOSED_TOKEN.test(typeText) ||
      (!typeText.includes("SqlToken") && this.types.listPropertyNames(node).includes("type"))
    );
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
    const value = firstArg === undefined || firstArg.type === "SpreadElement" ? node : firstArg;
    const typeCast = TYPE_CAST_MAP[method];

    if (typeCast) {
      this.values.push(value);
      return typeCast;
    }

    switch (method) {
      case "array":
        this.values.push(value);
        return this.buildArraySql(secondArg);
      case "unnest":
        return this.buildUnnestSql(value, secondArg);
      case "identifier":
        return buildIdentifierSql(firstArg);
      case "literalValue":
        return buildLiteralValueSql(firstArg);
      case "and":
        return this.buildBooleanSql(firstArg, "AND");
      case "or":
        return this.buildBooleanSql(firstArg, "OR");
      case "list":
        return this.buildListSql(firstArg, ", ");
      case "join":
        return this.buildListSql(firstArg, this.buildGlueSql(secondArg));
      default:
        return undefined;
    }
  }

  private buildArraySql(arg: Argument): string | false {
    const memberType = ast.estree.getStringValue(arg);

    if (memberType !== undefined) {
      return `$N::${memberType}[]`;
    }

    return arg !== undefined && this.isSlonikFragmentExpression(arg) ? "$N" : false;
  }

  private buildUnnestSql(tuples: TSESTree.Expression, columnTypes: Argument): string | false {
    if (columnTypes?.type !== "ArrayExpression") {
      return false;
    }

    const types = ast.estree.getStringLiterals({ nodes: columnTypes.elements });

    if (!types || types.length === 0) {
      return false;
    }

    this.values.push(...types.map(() => tuples));
    return `unnest(${types.map((type) => `$N::${type}[]`).join(", ")})`;
  }

  private buildGlueSql(arg: Argument): string | false {
    return arg === undefined || arg.type === "SpreadElement"
      ? false
      : (this.buildExpressionSql(arg) ?? false);
  }

  private buildListSql(list: Argument, glue: string | false): string | false {
    const members = this.findMembers(list)?.map((member) => this.buildValueSql(member));

    return glue === false || !members?.length || members.includes(false)
      ? false
      : members.join(glue);
  }

  private buildBooleanSql(list: Argument, operator: "AND" | "OR"): string | false {
    const members = this.findMembers(list)
      ?.map(findPresentMember)
      .filter((member) => !isAbsentMember(member))
      .map((member) => this.buildConditionSql(member));

    if (members === undefined || members.includes(false)) {
      return false;
    }

    if (members.length === 0) {
      return operator === "AND" ? "TRUE" : "FALSE";
    }

    const sql = members.map((member) => `(${member})`).join(` ${operator} `);
    return members.length === 1 ? sql : `(${sql})`;
  }

  private buildConditionSql(node: TSESTree.Expression): string | false {
    return ["boolean", "true"].includes(this.types.getTypeText(node))
      ? this.buildPlainValueSql(node)
      : (this.buildExpressionSql(node) ?? false);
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
    const root = ast.estree.getRoot(list);

    if (
      initializer === null ||
      ast.estree.getRoot(initializer) !== root ||
      this.types.isReassignable(list)
    ) {
      return undefined;
    }

    const isUnchanged = ast.estree
      .listDescendants(root)
      .filter((node) => node.type === "Identifier" && node.name === list.name)
      .every(({ parent }) => {
        return (
          (parent?.type === "VariableDeclarator" && parent.init === initializer) ||
          (parent?.type === "CallExpression" && this.isSlonikMethod(parent.callee))
        );
      });

    return isUnchanged ? ast.estree.unwrap(initializer) : undefined;
  }

  private isSlonikTemplate(node: TSESTree.TaggedTemplateExpression): boolean {
    const method = ast.estree.getMethodName({ node: node.tag });
    return method !== undefined && TEMPLATE_METHODS.has(method) && this.isSlonikMethod(node.tag);
  }

  private isSlonikFragmentExpression(node: TSESTree.CallExpressionArgument): boolean {
    if (node.type === "SpreadElement") {
      return false;
    }

    const current = ast.estree.unwrap(node);

    return (
      current.type === "TaggedTemplateExpression" &&
      ast.estree.getMethodName({ node: current.tag }) === "fragment" &&
      this.isSlonikMethod(current.tag)
    );
  }
}

function isExpression(
  node: TSESTree.Expression | TSESTree.SpreadElement | null,
): node is TSESTree.Expression {
  return node !== null && node.type !== "SpreadElement";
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
