import {
  ast,
  type QuerySourceMapEntry,
  type ResolvedQuery,
  typescript,
} from "@ts-safeql/plugin-utils";
import type * as ts from "typescript";
import { kyselyRuntime } from "./builder-runtime";
import { BuilderFragmentTypeChecker, type TypedBuilderFragment } from "./builder-type-check";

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

interface KyselyHelperCall {
  readonly helper: string;
  readonly arguments: ts.NodeArray<ts.Expression>;
}

type MethodCall = { receiver: ts.Expression; name: string; call: ts.CallExpression };

type SourceSpan = { start: number; end: number };

export class KyselyBuilderResolver {
  private readonly checker: ts.TypeChecker;
  private readonly sourceFile: ts.SourceFile;
  private readonly symbols: ast.TypeScriptSymbolResolver;
  private readonly runtime = kyselyRuntime;
  private readonly fragments: SourceSpan[] = [];
  private readonly typedFragments: TypedBuilderFragment[] = [];
  private readonly typeChecker: BuilderFragmentTypeChecker;
  private readonly openSchemaCalls = new Set<ts.CallExpression>();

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
      return this.evaluateDatabase(unwrapped);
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

  private evaluateDatabase(root: ts.Node): unknown {
    const schemaCall = this.findSchemaCall(root);

    if (schemaCall === undefined || this.openSchemaCalls.has(schemaCall)) {
      return this.runtime.createCompilerDatabase();
    }

    this.openSchemaCalls.add(schemaCall);
    return this.evaluateBuilderChain(schemaCall);
  }

  private findSchemaCall(root: ts.Node): ts.CallExpression | undefined {
    const initializer = typescript.isIdentifier(root)
      ? this.symbols.findInitializer(root)
      : undefined;

    const methodCall = initializer && this.toMethodCall(this.symbols.unwrap(initializer));
    return methodCall?.name === "withSchema" ? methodCall.call : undefined;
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

    if (typescript.isObjectLiteralExpression(unwrapped)) {
      return this.evaluateObjectLiteral(unwrapped);
    }

    return this.symbols.getStaticValue(unwrapped);
  }

  private evaluateObjectLiteral(node: ts.ObjectLiteralExpression): unknown {
    const entries = node.properties.map((property) => findObjectEntry(property));

    if (!entries.every((entry) => entry !== undefined)) {
      return ast.UNRESOLVED;
    }

    const values = this.evaluateEach(
      entries.map((entry) => entry.value),
      (value) => this.evaluateColumnValue(value),
    );

    if (values === ast.UNRESOLVED) {
      return values;
    }

    return Object.fromEntries(entries.map((entry, index) => [entry.name, values[index]]));
  }

  private evaluateColumnValue(node: ts.Expression): unknown {
    const value = this.evaluateArgumentValue(node);

    if (value !== ast.UNRESOLVED || this.mayBeCallback(node)) {
      return value;
    }

    return this.evaluateRuntimeValue(node);
  }

  private evaluateRuntimeValue(node: ts.Expression): unknown {
    const isKyselyExpression = this.listTypeMembers(node).some((type) => {
      return type.getProperty("toOperationNode") !== undefined;
    });

    return isKyselyExpression ? ast.UNRESOLVED : BOUND_PARAM_STUB;
  }

  private mayBeCallback(node: ts.Expression): boolean {
    return this.listTypeMembers(node).some((type) => {
      const isUntyped = type.flags & (typescript.TypeFlags.Any | typescript.TypeFlags.Unknown);
      return isUntyped || type.getCallSignatures().length > 0;
    });
  }

  private listTypeMembers(node: ts.Expression): readonly ts.Type[] {
    const type = this.checker.getApparentType(this.checker.getTypeAtLocation(node));
    return type.isUnion() ? type.types : [type];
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

    return this.evaluateRuntimeValue(expression);
  }

  private evaluateIdentifierInterpolation(
    identifier: ts.Identifier,
    identifiersBeingResolved: ReadonlySet<ts.Symbol>,
  ): unknown {
    const symbol = this.checker.getSymbolAtLocation(identifier);
    const initializer = this.symbols.findInitializer(identifier);

    if (symbol === undefined || initializer === undefined || identifiersBeingResolved.has(symbol)) {
      return this.evaluateRuntimeValue(identifier);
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

function findObjectEntry(
  property: ts.ObjectLiteralElementLike,
): { name: string; value: ts.Expression } | undefined {
  if (typescript.isShorthandPropertyAssignment(property)) {
    return { name: property.name.text, value: property.name };
  }

  if (
    !typescript.isPropertyAssignment(property) ||
    typescript.isComputedPropertyName(property.name)
  ) {
    return undefined;
  }

  return { name: property.name.text, value: property.initializer };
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

function getMethodName(call: ts.CallExpression): string | undefined {
  if (!typescript.isPropertyAccessExpression(call.expression)) {
    return undefined;
  }

  return call.expression.name.text;
}
