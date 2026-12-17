import type { TSESTree } from "@typescript-eslint/utils";
import {
  ast,
  definePlugin,
  quoteIdentifier,
  quoteIdentifierPath,
  quoteLiteral,
  type PluginProjectFacts,
  type PluginTypeFacts,
  type QuerySourceMapEntry,
  type ResolvedQuery,
  type ResolveQueryContext,
  type SafeQLPlugin,
  type StaticValue,
  type Unresolved,
  typescript,
} from "@ts-safeql/plugin-utils";
import type * as ts from "typescript";
import { kyselyRuntime } from "./builder-runtime";
import { BuilderFragmentTypeChecker, type TypedBuilderFragment } from "./builder-type-check";
import { runMigrations } from "./migrate";

type KyselyPluginConfig = {
  builder?: boolean;
};

const kyselyBuilderTypeNames = new Set([
  "QueryCreator",
  "Kysely",
  "Transaction",
  "ControlledTransaction",
]);

const whereLikeMethods = new Set(["where", "having", "andWhere", "orWhere", "and", "or", "on"]);

const singleBoundParamOperators = new Set([
  "=",
  "==",
  "!=",
  "<>",
  "<",
  "<=",
  ">",
  ">=",
  "like",
  "not like",
  "ilike",
  "not ilike",
  "~",
  "~*",
  "!~",
  "!~*",
  "@>",
  "<@",
]);

const BOUND_PARAM_STUB = 1;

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

interface KyselyHelperCall {
  readonly helper: string;
  readonly arguments: ts.NodeArray<ts.Expression>;
}

type MethodCall = { receiver: ts.Expression; name: string; call: ts.CallExpression };

type SourceSpan = { start: number; end: number };

class KyselyBuilderResolver {
  private readonly checker: ts.TypeChecker;
  private readonly sourceFile: ts.SourceFile;
  private readonly symbols: ast.TypeScriptSymbolResolver;
  private readonly runtime = kyselyRuntime;
  private readonly fragments: SourceSpan[] = [];
  private readonly typedFragments: TypedBuilderFragment[] = [];
  private readonly typeChecker: BuilderFragmentTypeChecker;

  constructor(checker: ts.TypeChecker, sourceFile: ts.SourceFile) {
    this.checker = checker;
    this.sourceFile = sourceFile;
    this.symbols = new ast.TypeScriptSymbolResolver(checker);
    this.typeChecker = new BuilderFragmentTypeChecker(this.typedFragments, checker);
  }

  resolve(tsNode: ts.Node): ResolvedQuery | "skip" {
    if (
      !typescript.isCallExpression(tsNode) ||
      !typescript.isPropertyAccessExpression(tsNode.expression)
    ) {
      return "skip";
    }

    const builder = this.evaluateBuilderChain(tsNode.expression.expression);

    if (builder === ast.UNRESOLVED || this.fragments.length === 0) {
      return "skip";
    }

    const resultSql = this.runtime.getCompiledSql(
      this.runtime.applyMethod({ receiver: builder, name: "compile", args: [] }),
    );

    if (!resultSql) {
      return "skip";
    }

    return {
      kind: "sql",
      text: resultSql,
      sourcemaps: this.buildBuilderSourcemaps(resultSql, tsNode),
      typeCheck: (ctx) => this.typeChecker.check(ctx),
    };
  }

  private buildBuilderSourcemaps(resultSql: string, tsNode: ts.Node): QuerySourceMapEntry[] {
    const nodeStart = tsNode.getStart(this.sourceFile);
    const sourceText = this.sourceFile.text;

    const wholeChain = { start: nodeStart, end: tsNode.getEnd() };
    const [onlyFragment] = this.fragments;
    const target = this.fragments.length === 1 ? onlyFragment : wholeChain;

    const text = sourceText.slice(target.start, target.end);

    return [
      {
        generated: { start: 0, end: resultSql.length, text: resultSql },
        original: { start: target.start - nodeStart, end: target.end - nodeStart, text },
      },
    ];
  }

  private isKyselyBuilderRoot(node: ts.Node): boolean {
    if (
      !typescript.isIdentifier(node) &&
      !typescript.isPropertyAccessExpression(node) &&
      !typescript.isElementAccessExpression(node) &&
      node.kind !== typescript.SyntaxKind.ThisKeyword
    ) {
      return false;
    }

    return this.isDerivedFromKyselyBuilder(
      this.checker.getApparentType(this.checker.getTypeAtLocation(node)),
    );
  }

  private isDerivedFromKyselyBuilder(type: ts.Type): boolean {
    const seen = new Set<ts.Type>();

    const walk = (current: ts.Type): boolean => {
      if (seen.has(current)) {
        return false;
      }

      seen.add(current);

      if (current.isUnionOrIntersection()) {
        return current.types.some(walk);
      }

      if (this.isKyselyBuilderSymbol(current.getSymbol() ?? current.aliasSymbol)) {
        return true;
      }

      const bases = current.isClassOrInterface() ? this.checker.getBaseTypes(current) : [];
      return bases.some(walk);
    };

    return walk(type);
  }

  private isKyselyBuilderSymbol(symbol: ts.Symbol | undefined): boolean {
    if (symbol === undefined || !kyselyBuilderTypeNames.has(symbol.getName())) {
      return false;
    }

    return this.symbols.isSymbolImportedFrom(symbol, "kysely");
  }

  private toMethodCall(node: ts.Node): MethodCall | undefined {
    if (!typescript.isCallExpression(node)) {
      return undefined;
    }

    const callee = this.symbols.unwrap(node.expression);

    if (!typescript.isPropertyAccessExpression(callee)) {
      return undefined;
    }

    return { receiver: callee.expression, name: callee.name.text, call: node };
  }

  private evaluateBuilderChain(node: ts.Expression): unknown {
    const unwrapped = this.symbols.unwrap(node);

    if (!typescript.isCallExpression(unwrapped) && this.isKyselyBuilderRoot(unwrapped)) {
      return this.runtime.createCompilerDatabase();
    }

    if (typescript.isNewExpression(unwrapped)) {
      return this.evaluatePluginConstruction(unwrapped);
    }

    if (typescript.isPropertyAccessExpression(unwrapped)) {
      const receiver = this.evaluateBuilderChain(unwrapped.expression);

      if (receiver === ast.UNRESOLVED) {
        return receiver;
      }

      return this.runtime.getMember(receiver, unwrapped.name.text);
    }

    const methodCall = this.toMethodCall(unwrapped);

    if (methodCall === undefined) {
      return ast.UNRESOLVED;
    }

    const receiver = this.evaluateBuilderChain(methodCall.receiver);

    if (receiver === ast.UNRESOLVED) {
      return receiver;
    }

    const args = this.evaluateCallArguments(methodCall.call);

    if (args === ast.UNRESOLVED) {
      return args;
    }

    return this.runtime.applyMethod({ receiver, name: methodCall.name, args });
  }

  private evaluatePluginConstruction(node: ts.NewExpression): unknown {
    if (!typescript.isIdentifier(node.expression)) {
      return ast.UNRESOLVED;
    }

    const args = this.evaluateEach(node.arguments ?? [], (arg) => {
      return this.symbols.getStaticValue(arg);
    });

    return args === ast.UNRESOLVED ? args : this.runtime.createPlugin(node.expression.text, args);
  }

  private evaluateCallArguments(call: ts.CallExpression): unknown[] | typeof ast.UNRESOLVED {
    if (this.isWhereLikeComparison(call)) {
      return this.evaluateWhereLikeComparisonArguments(call.arguments);
    }

    return this.evaluateEach(call.arguments, (arg) => this.evaluateArgumentValue(arg));
  }

  private evaluateEach(
    nodes: readonly ts.Expression[],
    evaluate: (node: ts.Expression) => unknown,
  ): unknown[] | typeof ast.UNRESOLVED {
    const values: unknown[] = [];

    for (const node of nodes) {
      const value = typescript.isSpreadElement(node) ? ast.UNRESOLVED : evaluate(node);

      if (value === ast.UNRESOLVED) {
        return ast.UNRESOLVED;
      }

      values.push(value);
    }

    return values;
  }

  private isWhereLikeComparison(call: ts.CallExpression): boolean {
    const methodName = getMethodName(call);
    const [columnArg] = call.arguments;

    return (
      methodName !== undefined &&
      whereLikeMethods.has(methodName) &&
      call.arguments.length === 3 &&
      !this.hasKyselySqlFragment(columnArg)
    );
  }

  private evaluateWhereLikeComparisonArguments(
    args: ts.NodeArray<ts.Expression>,
  ): unknown[] | typeof ast.UNRESOLVED {
    const [columnArg, operatorArg, valueArg] = args;
    const column = this.symbols.getStaticValue(columnArg);
    const operator = this.symbols.getStaticValue(operatorArg);

    if (typeof column !== "string" || typeof operator !== "string") {
      return ast.UNRESOLVED;
    }

    const value = this.evaluateComparisonValue(valueArg, operator);
    return value === ast.UNRESOLVED ? value : [column, operator, value];
  }

  private evaluateComparisonValue(valueArg: ts.Expression, operator: string): unknown {
    const value = this.symbols.getStaticValue(valueArg);

    if (value !== ast.UNRESOLVED) {
      return value;
    }

    return singleBoundParamOperators.has(operator) ? BOUND_PARAM_STUB : ast.UNRESOLVED;
  }

  private evaluateArgumentValue(arg: ts.Expression): unknown {
    const unwrapped = this.symbols.unwrap(arg);

    if (typescript.isFunctionLike(unwrapped) || typescript.isSpreadElement(unwrapped)) {
      return ast.UNRESOLVED;
    }

    if (this.hasKyselySqlFragment(unwrapped)) {
      return this.evaluateSqlExpressionChain(unwrapped);
    }

    if (typescript.isArrayLiteralExpression(unwrapped)) {
      return this.evaluateEach(unwrapped.elements, (element) => {
        return this.evaluateArgumentValue(element);
      });
    }

    if (typescript.isNewExpression(unwrapped)) {
      return this.evaluatePluginConstruction(unwrapped);
    }

    return this.symbols.getStaticValue(unwrapped);
  }

  private hasKyselySqlFragment(node: ts.Node): boolean {
    const u = this.symbols.unwrap(node);

    if (this.isKyselySqlTaggedTemplate(u)) {
      return true;
    }

    if (typescript.isCallExpression(u) || typescript.isPropertyAccessExpression(u)) {
      return this.hasKyselySqlFragment(u.expression);
    }

    return false;
  }

  private isKyselySqlTaggedTemplate(node: ts.Node): node is ts.TaggedTemplateExpression {
    return typescript.isTaggedTemplateExpression(node) && this.isImportedFromKysely(node.tag);
  }

  private evaluateSqlExpressionChain(node: ts.Node): unknown {
    const u = this.symbols.unwrap(node);

    if (this.isKyselySqlTaggedTemplate(u)) {
      this.fragments.push({ start: u.getStart(this.sourceFile), end: u.getEnd() });

      const typedFragment = this.toTypedFragment(u);

      if (typedFragment !== undefined) {
        this.typedFragments.push(typedFragment);
      }

      return this.evaluateEmbeddedSqlFragment(u.template, new Set());
    }

    if (typescript.isPropertyAccessExpression(u)) {
      const receiver = this.evaluateSqlExpressionChain(u.expression);
      return receiver === ast.UNRESOLVED ? receiver : this.runtime.getMember(receiver, u.name.text);
    }

    const methodCall = this.toMethodCall(u);

    if (methodCall === undefined) {
      return ast.UNRESOLVED;
    }

    const receiver = this.evaluateSqlExpressionChain(methodCall.receiver);

    if (receiver === ast.UNRESOLVED) {
      return receiver;
    }

    const args = this.evaluateEach(methodCall.call.arguments, (arg) => {
      return this.evaluateArgumentValue(arg);
    });

    if (args === ast.UNRESOLVED) {
      return args;
    }

    return this.runtime.applyMethod({ receiver, name: methodCall.name, args });
  }

  private evaluateEmbeddedSqlFragment(
    template: ts.TemplateLiteral,
    identifiersBeingResolved: ReadonlySet<ts.Symbol>,
  ): unknown {
    if (typescript.isNoSubstitutionTemplateLiteral(template)) {
      return this.runtime.applySqlTag([template.text], []);
    }

    const spans = template.templateSpans;

    const values = this.evaluateEach(
      spans.map((span) => span.expression),
      (expression) => this.evaluateInterpolation(expression, identifiersBeingResolved),
    );

    if (values === ast.UNRESOLVED) {
      return values;
    }

    return this.runtime.applySqlTag(
      [template.head.text, ...spans.map((span) => span.literal.text)],
      values,
    );
  }

  private evaluateInterpolation(
    expression: ts.Expression,
    identifiersBeingResolved: ReadonlySet<ts.Symbol>,
  ): unknown {
    const u = this.symbols.unwrap(expression);

    if (this.isKyselySqlTaggedTemplate(u)) {
      return this.evaluateEmbeddedSqlFragment(u.template, identifiersBeingResolved);
    }

    const helperCall = this.findKyselyHelperCall(u);

    if (helperCall !== undefined) {
      return this.evaluateSqlHelperCall(helperCall);
    }

    if (typescript.isIdentifier(u)) {
      return this.evaluateIdentifierInterpolation(u, identifiersBeingResolved);
    }

    return BOUND_PARAM_STUB;
  }

  private evaluateIdentifierInterpolation(
    identifier: ts.Identifier,
    identifiersBeingResolved: ReadonlySet<ts.Symbol>,
  ): unknown {
    const symbol = this.checker.getSymbolAtLocation(identifier);
    const initializer = this.symbols.findInitializer(identifier);

    if (symbol === undefined || initializer === undefined || identifiersBeingResolved.has(symbol)) {
      return BOUND_PARAM_STUB;
    }

    return this.evaluateInterpolation(initializer, new Set(identifiersBeingResolved).add(symbol));
  }

  private evaluateSqlHelperCall(call: KyselyHelperCall): unknown {
    const args = this.evaluateEach(call.arguments, (arg) => this.evaluateSqlHelperArgument(arg));

    if (args === ast.UNRESOLVED) {
      return args;
    }

    return this.runtime.applySqlHelper(call.helper, args);
  }

  private evaluateSqlHelperArgument(arg: ts.Expression): unknown {
    const u = this.symbols.unwrap(arg);

    if (this.isKyselySqlTaggedTemplate(u)) {
      return this.evaluateEmbeddedSqlFragment(u.template, new Set());
    }

    const helperCall = this.findKyselyHelperCall(u);

    if (helperCall !== undefined) {
      return this.evaluateSqlHelperCall(helperCall);
    }

    if (typescript.isArrayLiteralExpression(u)) {
      return this.evaluateEach(u.elements, (element) => this.evaluateSqlHelperArgument(element));
    }

    return this.symbols.getStaticValue(u);
  }

  private toTypedFragment(node: ts.TaggedTemplateExpression): TypedBuilderFragment | undefined {
    if (node.typeArguments === undefined || node.typeArguments.length === 0) {
      return undefined;
    }

    const alias = this.getSelectionAlias(node);

    if (alias !== undefined) {
      return { kind: "column", alias, tag: node };
    }

    if (this.isConditionFragment(node)) {
      return { kind: "condition", tag: node };
    }

    return undefined;
  }

  private isConditionFragment(node: ts.TaggedTemplateExpression): boolean {
    let current = getOutermostWrapper(node);
    let parent = current.parent;

    while (
      parent &&
      typescript.isPropertyAccessExpression(parent) &&
      parent.expression === current
    ) {
      current = parent;
      parent = parent.parent;
    }

    if (!parent || !typescript.isCallExpression(parent)) {
      return false;
    }

    const [argument] = parent.arguments;

    const isSoleArgument =
      parent.arguments.length === 1 &&
      (argument === current || this.symbols.unwrap(argument) === node);

    if (!isSoleArgument) {
      return false;
    }

    const callee = parent.expression;

    if (!typescript.isPropertyAccessExpression(callee)) {
      return false;
    }

    return whereLikeMethods.has(callee.name.text);
  }

  private getSelectionAlias(node: ts.TaggedTemplateExpression): string | undefined {
    const fragment = getOutermostWrapper(node);
    const asAccess = fragment.parent;

    if (
      !asAccess ||
      !typescript.isPropertyAccessExpression(asAccess) ||
      asAccess.expression !== fragment ||
      asAccess.name.text !== "as"
    ) {
      return undefined;
    }

    const asCall = asAccess.parent;

    if (!asCall || !typescript.isCallExpression(asCall) || asCall.expression !== asAccess) {
      return undefined;
    }

    const [aliasArg] = asCall.arguments;

    if (aliasArg === undefined) {
      return undefined;
    }

    const alias = this.symbols.getStaticValue(aliasArg);
    return typeof alias === "string" ? alias : undefined;
  }

  private isImportedFromKysely(node: ts.Node): boolean {
    return this.symbols.isImportedFrom(node, "kysely");
  }

  private findKyselyHelperCall(node: ts.Node): KyselyHelperCall | undefined {
    if (
      !typescript.isCallExpression(node) ||
      !typescript.isPropertyAccessExpression(node.expression) ||
      !this.isImportedFromKysely(node.expression)
    ) {
      return undefined;
    }

    return { helper: node.expression.name.text, arguments: node.arguments };
  }
}

class KyselyExpressionSqlBuilder {
  private readonly types: PluginTypeFacts;
  private readonly openInitializers = new Set<TSESTree.Expression>();

  constructor(types: PluginTypeFacts) {
    this.types = types;
  }

  buildExpressionSQL(node: TSESTree.Expression): string | false | undefined {
    const expression = ast.estree.unwrap(node);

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

function getOutermostWrapper(node: ts.Node): ts.Node {
  let current = node;

  while (
    current.parent &&
    (typescript.isParenthesizedExpression(current.parent) ||
      typescript.isAsExpression(current.parent) ||
      typescript.isNonNullExpression(current.parent)) &&
    current.parent.expression === current
  ) {
    current = current.parent;
  }

  return current;
}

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

function isKyselyTag(node: TSESTree.Expression, types: PluginTypeFacts): boolean {
  const root = ast.estree.getRootIdentifier({ node });
  return root !== undefined && types.isImportedFrom({ node: root, moduleName: "kysely" });
}

function getMethodName(call: ts.CallExpression): string | undefined {
  if (!typescript.isPropertyAccessExpression(call.expression)) {
    return undefined;
  }

  return call.expression.name.text;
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
