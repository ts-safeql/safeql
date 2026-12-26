import {
  ast,
  type QuerySourceMapEntry,
  type ResolvedQuery,
  typescript,
} from "@ts-safeql/plugin-utils";
import type * as ts from "typescript";
import { kyselyRuntime } from "./builder-runtime";
import { BuilderFragmentTypeChecker, type TypedBuilderFragment } from "./builder-type-check";
import type { CamelCaseNames } from "./camel-case-names";
import { evaluateEach, SqlFragmentReader } from "./sql-fragment-reader";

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

type MethodCall = { receiver: ts.Expression; name: string; call: ts.CallExpression };

type KyselyBuilderResolverParams = {
  checker: ts.TypeChecker;
  sourceFile: ts.SourceFile;
  camelCase: CamelCaseNames | undefined;
};

type SourceSpan = { start: number; end: number };

export class KyselyBuilderResolver {
  private readonly checker: ts.TypeChecker;
  private readonly sourceFile: ts.SourceFile;
  private readonly camelCase: CamelCaseNames | undefined;
  private readonly symbols: ast.TypeScriptSymbolResolver;
  private readonly runtime = kyselyRuntime;
  private readonly fragments: SourceSpan[] = [];
  private readonly typedFragments: TypedBuilderFragment[] = [];
  private readonly typeChecker: BuilderFragmentTypeChecker;
  private readonly fragmentReader: SqlFragmentReader;

  constructor({ checker, sourceFile, camelCase }: KyselyBuilderResolverParams) {
    this.checker = checker;
    this.sourceFile = sourceFile;
    this.camelCase = camelCase;
    this.symbols = new ast.TypeScriptSymbolResolver(checker);
    this.fragmentReader = new SqlFragmentReader(checker);

    this.typeChecker = new BuilderFragmentTypeChecker({
      fragments: this.typedFragments,
      checker,
      camelCase,
    });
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
    const database = this.runtime.createCompilerDatabase(this.camelCase ? [this.camelCase] : []);
    const schemaCall = this.findSchemaCall(root);

    if (schemaCall === undefined) {
      return database;
    }

    const args = this.isConstant(root) ? this.evaluateCallArguments(schemaCall) : ast.UNRESOLVED;

    return args === ast.UNRESOLVED
      ? args
      : this.runtime.applyMethod({ receiver: database, name: "withSchema", args });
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

    const args = evaluateEach(node.arguments ?? [], (arg) => {
      return this.symbols.getStaticValue(arg);
    });

    return args === ast.UNRESOLVED ? args : this.runtime.createPlugin(node.expression.text, args);
  }

  private evaluateCallArguments(call: ts.CallExpression): unknown[] | typeof ast.UNRESOLVED {
    if (this.isWhereLikeComparison(call)) {
      return this.evaluateWhereLikeComparisonArguments(call.arguments);
    }

    return evaluateEach(call.arguments, (arg) => this.evaluateArgumentValue(arg));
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
    const value = this.evaluateArgumentValue(valueArg);

    if (value !== ast.UNRESOLVED || !singleBoundParamOperators.has(operator)) {
      return value;
    }

    return this.fragmentReader.readRuntimeValue(valueArg);
  }

  private evaluateArgumentValue(arg: ts.Expression): unknown {
    const unwrapped = this.symbols.unwrap(arg);

    if (typescript.isFunctionLike(unwrapped) || typescript.isSpreadElement(unwrapped)) {
      return ast.UNRESOLVED;
    }

    if (this.hasKyselySqlFragment(unwrapped)) {
      return this.evaluateSqlExpressionChain(unwrapped);
    }

    if (this.isFragmentConstant(unwrapped)) {
      this.addFragment(unwrapped);
      return this.fragmentReader.read(unwrapped);
    }

    if (typescript.isArrayLiteralExpression(unwrapped)) {
      return evaluateEach(unwrapped.elements, (element) => {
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

  private isConstant(node: ts.Node): boolean {
    return typescript.isIdentifier(node) && this.fragmentReader.findConstant(node) !== undefined;
  }

  private isFragmentConstant(node: ts.Node): node is ts.Identifier {
    const initializer = typescript.isIdentifier(node)
      ? this.fragmentReader.findConstant(node)
      : undefined;

    return (
      initializer !== undefined && this.fragmentReader.isSqlTag(this.symbols.unwrap(initializer))
    );
  }

  private addFragment(node: ts.Node): void {
    this.fragments.push({ start: node.getStart(this.sourceFile), end: node.getEnd() });
  }

  private evaluateObjectLiteral(node: ts.ObjectLiteralExpression): unknown {
    const entries = node.properties.map((property) => findObjectEntry(property));

    if (!entries.every((entry) => entry !== undefined)) {
      return ast.UNRESOLVED;
    }

    const values = evaluateEach(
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

    return this.fragmentReader.readRuntimeValue(node);
  }

  private mayBeCallback(node: ts.Expression): boolean {
    return this.fragmentReader.listTypeMembers(node).some((type) => {
      const isUntyped = type.flags & (typescript.TypeFlags.Any | typescript.TypeFlags.Unknown);
      return isUntyped || type.getCallSignatures().length > 0;
    });
  }

  private hasKyselySqlFragment(node: ts.Node): boolean {
    const u = this.symbols.unwrap(node);

    if (this.fragmentReader.isSqlTag(u)) {
      return true;
    }

    if (typescript.isCallExpression(u) || typescript.isPropertyAccessExpression(u)) {
      return this.hasKyselySqlFragment(u.expression);
    }

    return false;
  }

  private evaluateSqlExpressionChain(node: ts.Node): unknown {
    const u = this.symbols.unwrap(node);

    if (this.fragmentReader.isSqlTag(u)) {
      this.addFragment(u);

      const typedFragment = this.toTypedFragment(u);

      if (typedFragment !== undefined) {
        this.typedFragments.push(typedFragment);
      }

      return this.fragmentReader.read(u);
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

    const args = evaluateEach(methodCall.call.arguments, (arg) => {
      return this.evaluateArgumentValue(arg);
    });

    if (args === ast.UNRESOLVED) {
      return args;
    }

    return this.runtime.applyMethod({ receiver, name: methodCall.name, args });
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
