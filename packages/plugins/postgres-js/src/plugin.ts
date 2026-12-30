import type { TSESTree } from "@typescript-eslint/utils";
import {
  ast,
  definePlugin,
  type ExpressionSql,
  quoteIdentifierPath,
  type PluginTypeFacts,
} from "@ts-safeql/plugin-utils";
import { findTypeName, toArrayTypeName } from "./type-names";

export default definePlugin({
  name: "postgres-js",
  package: "@ts-safeql/plugin-postgres-js",
  setup() {
    return {
      connectionDefaults: {
        targets: [{ tag: "sql", transform: "{type}[]" }],
      },
      checksChoices: true,
      onTarget: ({ node, context }) => {
        const tags = new PostgresTagResolver(context.types);

        if (!tags.isPostgresTag(node.tag)) {
          return undefined;
        }

        if (isNestedFragment(node) || tags.isFragmentVariable(node)) {
          return false;
        }

        return {};
      },
      onExpression: ({ node, context }) => {
        const builder = new PostgresExpressionSqlBuilder(context.types);

        return (
          builder.buildValueSQL(node) ??
          builder.buildRowSQL(node, context.precedingSQL) ??
          builder.buildFragmentSQL(node) ??
          builder.buildExpressionSQL(node, context.precedingSQL)
        );
      },
    };
  },
});

const { estree } = ast;

const runtimeValue = Symbol("runtimeValue");

const unresolvedValue = Symbol("unresolvedValue");

type StaticValue =
  | null
  | undefined
  | string
  | number
  | boolean
  | bigint
  | typeof runtimeValue
  | StaticValue[]
  | { [key: string]: StaticValue };

type PostgresHelper = "client" | "typed" | "json" | "array" | "unsafe";

const POSTGRES_CLIENT_TYPE_NAMES = new Set(["Sql", "TransactionSql", "ReservedSql", "ISql"]);

class PostgresExpressionSqlBuilder {
  private readonly types: PluginTypeFacts;
  private readonly tags: PostgresTagResolver;
  private readonly values: StaticValueReader;
  private readonly openInitializers = new Set<TSESTree.Expression>();

  constructor(types: PluginTypeFacts) {
    this.types = types;
    this.tags = new PostgresTagResolver(types);
    this.values = new StaticValueReader(types);
  }

  buildValueSQL(node: TSESTree.Expression): ExpressionSql | undefined {
    const expression = this.resolveExpression(node, new Set());

    if (expression.type !== "CallExpression") {
      return undefined;
    }

    const [value, type] = expression.arguments;

    if (value === undefined || value.type === "SpreadElement") {
      return undefined;
    }

    switch (this.tags.findHelper(expression.callee)) {
      case "typed":
        return { sql: buildTypedPlaceholder(this.findDeclaredType(type)), values: [value] };
      case "json":
        return { sql: "$N::jsonb", values: [value] };
      case "array":
        return { sql: this.buildArraySQL(value, type), values: [value] };
      default:
        return undefined;
    }
  }

  buildRowSQL(node: TSESTree.Expression, precedingSQL: string): ExpressionSql | undefined {
    const call = estree.unwrap(node);

    if (call.type !== "CallExpression") {
      return undefined;
    }

    const [written, ...columnArgs] = call.arguments;
    const value = this.values.getStaticValue(written);
    const expandsRows = getLastPositionedHelperKeyword(precedingSQL) === "insert";
    const rows = Array.isArray(value) && !expandsRows ? undefined : getObjectRows(value);
    const columnNames = this.findColumnNames(columnArgs);
    const sql = this.buildExpressionSQL(call, precedingSQL);

    if (rows === undefined || columnNames === undefined || typeof sql !== "string") {
      return undefined;
    }

    const literal = unwrapRow(written);
    const literals = literal?.type === "ArrayExpression" ? literal.elements : [literal];

    const values = literals.flatMap((row) => {
      return getWrittenColumns(rows, columnNames).map((name) => findRowValue(row, name) ?? call);
    });

    return { sql, values, canReplaceValues: true };
  }

  buildFragmentSQL(node: TSESTree.Expression): ExpressionSql | undefined {
    const expression = this.resolveExpression(node, new Set());

    if (
      expression.type !== "TaggedTemplateExpression" ||
      !this.tags.isPostgresTag(expression.tag)
    ) {
      return undefined;
    }

    const template = expression.quasi;
    const sql = this.buildTemplateSQL(template);
    return sql === false ? undefined : { sql, values: [], template };
  }

  buildExpressionSQL(node: TSESTree.Expression, precedingSQL: string): string | false | undefined {
    const value = this.buildValueSQL(node);

    if (value !== undefined) {
      return value.sql;
    }

    const expression = estree.unwrap(node);

    if (expression.type === "TaggedTemplateExpression" && this.tags.isPostgresTag(expression.tag)) {
      return this.buildTemplateSQL(expression.quasi);
    }

    if (expression.type === "Identifier") {
      return this.buildVariableSQL(expression, precedingSQL);
    }

    if (expression.type !== "CallExpression") {
      return undefined;
    }

    switch (this.tags.findHelper(expression.callee)) {
      case "client":
        return this.buildDynamicHelperSQL(expression, precedingSQL);
      case "unsafe":
        return this.buildUnsafeHelperSQL(expression);
      default:
        return undefined;
    }
  }

  private resolveExpression(
    node: TSESTree.Expression,
    visited: ReadonlySet<TSESTree.Expression>,
  ): TSESTree.Expression {
    const expression = estree.unwrap(node);

    if (expression.type !== "Identifier" || visited.has(expression)) {
      return expression;
    }

    const initializer = this.types.resolveInitializer(expression);

    return initializer === null || this.types.isReassignable(expression)
      ? expression
      : this.resolveExpression(initializer, new Set(visited).add(expression));
  }

  private findDeclaredType(type: TSESTree.CallExpressionArgument | undefined): string | undefined {
    if (type === undefined || type.type === "SpreadElement") {
      return undefined;
    }

    const oid = this.resolveExpression(type, new Set());
    return oid.type === "Identifier" ? undefined : findTypeName(this.values.getStaticValue(oid));
  }

  private buildArraySQL(
    value: TSESTree.Expression,
    type: TSESTree.CallExpressionArgument | undefined,
  ): string {
    const element =
      type === undefined ? this.findElementTypeName(value) : this.findDeclaredType(type);

    return buildTypedPlaceholder(element === undefined ? undefined : toArrayTypeName(element));
  }

  private findElementTypeName(value: TSESTree.Expression): string | undefined {
    const [first = null] = this.types.listTupleElementTypeTexts(value) ?? [];
    const element = first ?? this.types.getArrayElementTypeText(value);
    const members = (element ?? this.types.getTypeText(value)).split(" | ");
    const [only, ...others] = new Set(members.map((member) => findSentTypeName(member)));

    if (others.length === 0) {
      return only;
    }

    const array = this.resolveExpression(value, new Set());
    const [written = null] = array.type === "ArrayExpression" ? array.elements : [];

    return written === null || written.type === "SpreadElement"
      ? undefined
      : findSentTypeName(this.types.getTypeText(written));
  }

  private buildVariableSQL(
    identifier: TSESTree.Identifier,
    precedingSQL: string,
  ): string | false | undefined {
    const initializer = this.types.resolveInitializer(identifier);

    if (!initializer || this.openInitializers.has(initializer)) {
      return undefined;
    }

    if (this.buildValueSQL(initializer) !== undefined) {
      return "$N";
    }

    this.openInitializers.add(initializer);
    const sql = this.buildExpressionSQL(initializer, precedingSQL);
    this.openInitializers.delete(initializer);

    return sql;
  }

  private buildUnsafeHelperSQL(call: TSESTree.CallExpression): string | undefined {
    const [sqlArg] = call.arguments;
    const value = this.values.getStaticValue(sqlArg);
    return typeof value === "string" ? value : undefined;
  }

  private buildTemplateSQL(template: TSESTree.TemplateLiteral) {
    return estree.resolveTemplateText(template, (node, precedingSQL) => {
      return this.buildExpressionSQL(node, precedingSQL) ?? "$N";
    });
  }

  private buildDynamicHelperSQL(call: TSESTree.CallExpression, precedingSQL: string) {
    const [firstArg, ...columnArgs] = call.arguments;
    const firstValue = this.values.getStaticValue(firstArg);
    const columnNames = this.findColumnNames(columnArgs);

    if (firstArg === undefined || columnNames === undefined) {
      return false;
    }

    if (typeof firstValue === "string") {
      return escapeIdentifiers([firstValue, ...columnNames]);
    }

    const helperKind = getLastPositionedHelperKeyword(precedingSQL);

    const staticSQL =
      firstValue === unresolvedValue
        ? undefined
        : buildPositionedHelperSQL({ helperKind, value: firstValue, columnNames });

    return staticSQL ?? this.buildRuntimeHelperSQL(firstArg, helperKind, columnNames);
  }

  private buildRuntimeHelperSQL(
    node: TSESTree.Node,
    helperKind: string | undefined,
    columnNames: string[],
  ): string | false | undefined {
    const element = this.types.getArrayElementTypeText(node);
    const keys = this.types.listRowKeys?.(node) ?? null;
    const names = columnNames.length > 0 ? columnNames : [...(keys ?? [])];

    if (helperKind === "insert" && names.length > 0) {
      return buildInsertHelperSQL(toRuntimeRow(names), names);
    }

    if (helperKind === "update" && names.length > 0 && element === null) {
      return buildUpdateHelperSQL(toRuntimeRow(names), names);
    }

    if (helperKind === "in" && keys?.length === 0 && element !== null) {
      return buildPlaceholders(1);
    }

    if (keys === null || helperKind === "values") {
      return false;
    }

    const isValid =
      keys.length > 0
        ? isSelectHelper(helperKind)
        : (element ?? this.types.getTypeText(node)) !== "number";

    return isValid ? false : undefined;
  }

  private findColumnNames(nodes: readonly TSESTree.CallExpressionArgument[]): string[] | undefined {
    if (nodes.length === 0) {
      return [];
    }

    if (nodes.length === 1) {
      const [onlyNode] = nodes;
      const value = this.values.getStaticValue(onlyNode);

      if (isStringArray(value)) {
        return value;
      }
    }

    const names: string[] = [];

    for (const node of nodes) {
      const value = this.values.getStaticValue(node);

      if (typeof value !== "string") {
        return undefined;
      }

      names.push(value);
    }

    return names;
  }
}

class PostgresTagResolver {
  private readonly clients = new Map<TSESTree.Identifier, boolean>();

  constructor(private readonly types: PluginTypeFacts) {}

  isPostgresTag(node: TSESTree.Expression): boolean {
    const expression = estree.unwrap(node);

    return expression.type === "Identifier"
      ? this.isPostgresSqlIdentifier(expression)
      : this.hasPostgresClientType(node);
  }

  findHelper(callee: TSESTree.Expression): PostgresHelper | undefined {
    if (this.isPostgresTag(callee)) {
      return "client";
    }

    const expression = estree.unwrap(callee);

    if (expression.type !== "MemberExpression") {
      return undefined;
    }

    const owner = this.findHelper(expression.object);

    return owner === "client" ? findClientHelper(expression) : owner;
  }

  isFragmentVariable(node: TSESTree.TaggedTemplateExpression): boolean {
    const initializer = getOutermostChoice(node);

    return (
      initializer.parent?.type === "VariableDeclarator" &&
      initializer.parent.init === initializer &&
      this.isInterpolatedAsFragment(initializer)
    );
  }

  private isPostgresSqlIdentifier(identifier: TSESTree.Identifier): boolean {
    const known = this.clients.get(identifier);

    if (known !== undefined) {
      return known;
    }

    this.clients.set(identifier, false);
    const isClient = this.isPostgresClient(identifier);
    this.clients.set(identifier, isClient);

    return isClient;
  }

  private isPostgresClient(identifier: TSESTree.Identifier): boolean {
    const initializer = this.types.resolveInitializer(identifier);

    if (initializer && this.isPostgresSqlInitializer(initializer)) {
      return true;
    }

    return this.hasPostgresClientType(identifier) || this.isTransactionSqlParameter(identifier);
  }

  private hasPostgresClientType(node: TSESTree.Expression): boolean {
    return this.types
      .listTypeNamesFrom(node, "postgres")
      .some((name) => POSTGRES_CLIENT_TYPE_NAMES.has(name));
  }

  private isPostgresSqlInitializer(node: TSESTree.Expression): boolean {
    const expression = estree.unwrap(node);

    switch (expression.type) {
      case "Identifier":
        return this.isPostgresSqlIdentifier(expression);
      case "CallExpression":
        return this.isPostgresSqlCall(expression);
      default:
        return false;
    }
  }

  private isPostgresSqlCall(call: TSESTree.CallExpression): boolean {
    const rootIdentifier = estree.getRootIdentifier({ node: call.callee });

    if (!rootIdentifier) {
      return false;
    }

    if (this.types.isImportedFrom({ node: rootIdentifier, moduleName: "postgres" })) {
      return true;
    }

    return (
      call.callee.type === "MemberExpression" &&
      estree.getMethodName({ node: call.callee }) === "reserve" &&
      this.isPostgresTag(call.callee.object)
    );
  }

  private isTransactionSqlParameter(identifier: TSESTree.Identifier): boolean {
    return this.types
      .listDeclarations(identifier)
      .some((declaration) => this.isTransactionCallbackParameter(declaration));
  }

  private isTransactionCallbackParameter(declaration: TSESTree.Node) {
    const callback = declaration.parent;

    if (!callback || !isFunctionNode(callback) || !callback.params.some((p) => p === declaration)) {
      return false;
    }

    const call = callback.parent;

    if (call?.type !== "CallExpression" || call.callee.type !== "MemberExpression") {
      return false;
    }

    switch (estree.getMethodName({ node: call.callee })) {
      case "begin":
      case "savepoint":
        return this.isPostgresTag(call.callee.object);
      default:
        return false;
    }
  }

  private isInterpolatedAsFragment(fragment: TSESTree.Node): boolean {
    const seen = new Set<TSESTree.Expression>();

    const isReference = (node: TSESTree.Node): boolean => {
      const isFragment =
        node.type === "Identifier" && getOutermostChoice(node).parent?.type !== "AwaitExpression";

      const initializer = isFragment ? this.types.resolveInitializer(node) : null;

      if (initializer === null || seen.has(initializer)) {
        return false;
      }

      if (initializer === fragment) {
        return true;
      }

      seen.add(initializer);

      return estree.hasDescendant(initializer, (child) => {
        return getOutermostChoice(child) === initializer && isReference(child);
      });
    };

    return estree.hasDescendant(estree.getRoot(fragment), (node) => {
      return (
        node.type === "TaggedTemplateExpression" &&
        node.quasi.expressions.some((expression) => {
          return estree.hasDescendant(expression, isReference);
        }) &&
        this.isTagOfClient(node.tag)
      );
    });
  }

  private isTagOfClient(tag: TSESTree.Expression): boolean {
    if (this.isPostgresTag(tag)) {
      return true;
    }

    const expression = estree.unwrap(tag);

    switch (expression.type) {
      case "MemberExpression":
        return this.isTagOfClient(expression.object);
      case "CallExpression":
        return this.isTagOfClient(expression.callee);
      default:
        return false;
    }
  }
}

class StaticValueReader {
  private readonly values = new Map<TSESTree.Node, StaticValue | typeof unresolvedValue>();

  constructor(private readonly types: PluginTypeFacts) {}

  getStaticValue(node: TSESTree.Node | null | undefined): StaticValue | typeof unresolvedValue {
    if (!node) {
      return unresolvedValue;
    }

    const expression = estree.unwrap(node);
    const known = this.values.get(expression);

    if (known !== undefined) {
      return known;
    }

    this.values.set(expression, unresolvedValue);
    const value = this.readValue(expression);
    this.values.set(expression, value);

    return value;
  }

  private readValue(expression: TSESTree.Node): StaticValue | typeof unresolvedValue {
    switch (expression.type) {
      case "Literal":
        return getLiteralValue(expression);
      case "Identifier":
        return this.getIdentifierValue(expression);
      case "TemplateLiteral":
        return this.getTemplateValue(expression);
      case "ArrayExpression":
        return this.getArrayValue(expression);
      case "ObjectExpression":
        return this.getObjectValue(expression);
      default:
        return unresolvedValue;
    }
  }

  private getIdentifierValue(
    identifier: TSESTree.Identifier,
  ): StaticValue | typeof unresolvedValue {
    if (identifier.name === "undefined") {
      return undefined;
    }

    const initializer = this.types.resolveInitializer(identifier);

    if (!initializer) {
      return unresolvedValue;
    }

    return this.getStaticValue(initializer);
  }

  private getTemplateValue(
    template: TSESTree.TemplateLiteral,
  ): StaticValue | typeof unresolvedValue {
    return estree.resolveTemplateText(template, (expression) => {
      const value = this.getStaticValue(expression);

      if (value === unresolvedValue || Array.isArray(value) || isStaticRecord(value)) {
        return unresolvedValue;
      }

      return String(value);
    });
  }

  private getArrayValue(array: TSESTree.ArrayExpression): StaticValue | typeof unresolvedValue {
    const values: StaticValue[] = [];

    for (const element of array.elements) {
      if (element === null || element.type === "SpreadElement") {
        return unresolvedValue;
      }

      values.push(this.getElementValue(element));
    }

    return values;
  }

  private getObjectValue(object: TSESTree.ObjectExpression): StaticValue | typeof unresolvedValue {
    const entries: Record<string, StaticValue> = {};

    for (const property of object.properties) {
      if (property.type !== "Property") {
        return unresolvedValue;
      }

      const key = getPropertyKey(property);

      if (key === undefined) {
        return unresolvedValue;
      }

      entries[key] = this.getElementValue(property.value);
    }

    return entries;
  }

  private getElementValue(node: TSESTree.Node): StaticValue {
    const value = this.getStaticValue(node);
    return value === unresolvedValue ? runtimeValue : value;
  }
}

function isNestedFragment(node: TSESTree.TaggedTemplateExpression): boolean {
  return getOutermostChoice(node).parent?.type === "TemplateLiteral";
}

function getOutermostChoice(node: TSESTree.Node): TSESTree.Node {
  const { parent } = node;

  if (
    parent?.type === "LogicalExpression" ||
    (parent?.type === "ConditionalExpression" && parent.test !== node)
  ) {
    return getOutermostChoice(parent);
  }

  const isTypeAssertion =
    parent && parent.type !== "AwaitExpression" && estree.unwrap(parent) !== parent;

  return isTypeAssertion ? getOutermostChoice(parent) : node;
}

function buildTypedPlaceholder(type: string | undefined): string {
  return type === undefined ? "$N" : `$N::${type}`;
}

function findSentTypeName(typeText: string): string | undefined {
  switch (typeText.replace(/(\[\])+$/, "")) {
    case "any":
    case "unknown":
    case "never":
      return undefined;
    case "boolean":
    case "true":
    case "false":
      return "bool";
    case "bigint":
      return "int8";
    case "Date":
      return "timestamptz";
    case "Buffer":
    case "Uint8Array":
      return "bytea";
    default:
      return "text";
  }
}

function findClientHelper(member: TSESTree.MemberExpression): PostgresHelper | undefined {
  const name = estree.getMethodName({ node: member });

  switch (name) {
    case "typed":
    case "types":
      return "typed";
    case "json":
    case "array":
    case "unsafe":
      return name;
    default:
      return undefined;
  }
}

type FunctionNode =
  TSESTree.ArrowFunctionExpression | TSESTree.FunctionExpression | TSESTree.FunctionDeclaration;

function isFunctionNode(node: TSESTree.Node): node is FunctionNode {
  switch (node.type) {
    case "ArrowFunctionExpression":
    case "FunctionExpression":
    case "FunctionDeclaration":
      return true;
    default:
      return false;
  }
}

type BuildPositionedHelperSQLOptions = {
  helperKind: string | undefined;
  value: StaticValue;
  columnNames: string[];
};

function buildPositionedHelperSQL({
  helperKind,
  value,
  columnNames,
}: BuildPositionedHelperSQLOptions): string | false | undefined {
  switch (helperKind) {
    case "insert":
      return buildInsertHelperSQL(value, columnNames);
    case "update":
      return buildUpdateHelperSQL(value, columnNames);
    case "in":
      return buildInHelperSQL(value);
    case "values":
      return buildValuesHelperSQL(value);
    case "select":
    case "as":
    case "returning":
      return buildSelectHelperSQL(value, columnNames);
    default:
      return isStringArray(value) ? escapeIdentifiers(value) : undefined;
  }
}

function getLiteralValue(literal: TSESTree.Literal): StaticValue | typeof unresolvedValue {
  if ("regex" in literal) {
    return unresolvedValue;
  }

  if ("bigint" in literal) {
    return BigInt(literal.bigint);
  }

  return literal.value;
}

function unwrapRow(node: TSESTree.Node | null): TSESTree.Node | null {
  return node?.type === "TSSatisfiesExpression" || isConstAssertion(node)
    ? unwrapRow(node.expression)
    : node;
}

function isConstAssertion(node: TSESTree.Node | null): node is TSESTree.TSAsExpression {
  if (node?.type !== "TSAsExpression" || node.typeAnnotation.type !== "TSTypeReference") {
    return false;
  }

  const { typeName } = node.typeAnnotation;
  return typeName.type === "Identifier" && typeName.name === "const";
}

function findRowValue(node: TSESTree.Node | null, column: string): TSESTree.Expression | undefined {
  const row = unwrapRow(node);
  const properties = row?.type === "ObjectExpression" ? row.properties : [];

  const value = properties
    .filter((property) => property.type === "Property")
    .findLast((property) => getPropertyKey(property) === column)?.value;

  return value?.type === "ArrayPattern" || value?.type === "ObjectPattern" ? undefined : value;
}

function getPropertyKey(property: TSESTree.Property): string | undefined {
  if (property.computed) {
    return undefined;
  }

  if (property.key.type === "Identifier") {
    return property.key.name;
  }

  return property.key.type === "Literal" ? String(property.key.value) : undefined;
}

function buildSelectHelperSQL(value: StaticValue, columnNames: string[]): string | undefined {
  if (isStringArray(value)) {
    return escapeIdentifiers(value);
  }

  if (!isStaticRecord(value)) {
    return undefined;
  }

  const names = columnNames.length > 0 ? columnNames : Object.keys(value);

  return names.map((name) => `$N AS ${quoteIdentifierPath(name)}`).join(", ");
}

function buildInsertHelperSQL(value: StaticValue, columnNames: string[]): string | undefined {
  const rows = getObjectRows(value);

  if (!rows) {
    return undefined;
  }

  const names = getWrittenColumns(rows, columnNames);
  const values = rows.map(() => buildPlaceholders(names.length)).join(", ");

  return `(${escapeIdentifiers(names)}) values ${values}`;
}

function buildUpdateHelperSQL(value: StaticValue, columnNames: string[]): string | undefined {
  if (!isStaticRecord(value)) {
    return undefined;
  }

  const names = columnNames.length > 0 ? columnNames : Object.keys(value);

  return names.map((name) => `${quoteIdentifierPath(name)} = $N`).join(", ");
}

function buildInHelperSQL(value: StaticValue): string | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }

  if (value.length === 0) {
    return "(null)";
  }

  return buildPlaceholders(value.length);
}

function buildValuesHelperSQL(value: StaticValue): string | false | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }

  if (value.length === 0) {
    return "()";
  }

  if (value.includes(runtimeValue)) {
    return false;
  }

  if (value.every(Array.isArray)) {
    return value.map((row) => buildPlaceholders(row.length)).join(", ");
  }

  return buildPlaceholders(value.length);
}

function getWrittenColumns(
  [row]: Array<Record<string, StaticValue>>,
  columnNames: string[],
): string[] {
  return columnNames.length > 0 ? columnNames : Object.keys(row);
}

function getObjectRows(
  value: StaticValue | typeof unresolvedValue,
): Array<Record<string, StaticValue>> | undefined {
  if (isStaticRecord(value)) {
    return [value];
  }

  if (!Array.isArray(value) || value.length === 0) {
    return undefined;
  }

  if (!value.every(isStaticRecord)) {
    return undefined;
  }

  return value;
}

function getLastPositionedHelperKeyword(precedingSQL: string): string | undefined {
  const lastMatch = [
    ...precedingSQL.matchAll(
      /(?:^|[\s(])(insert|update|in|values|select|as|returning)(?=$|[\s(])/gi,
    ),
  ].at(-1);

  if (lastMatch === undefined) {
    return undefined;
  }

  const [, keyword] = lastMatch;
  return keyword.toLowerCase();
}

function buildPlaceholders(count: number): string {
  return `(${Array.from({ length: count }, () => "$N").join(", ")})`;
}

function isSelectHelper(helperKind: string | undefined): boolean {
  return helperKind === "select" || helperKind === "as" || helperKind === "returning";
}

function toRuntimeRow(names: string[]): Record<string, StaticValue> {
  return Object.fromEntries(names.map((name) => [name, runtimeValue]));
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isStaticRecord(value: unknown): value is Record<string, StaticValue> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function escapeIdentifiers(names: string[]): string {
  return names.map(quoteIdentifierPath).join(", ");
}
