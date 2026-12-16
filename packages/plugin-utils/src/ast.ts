import path from "path";
import type * as ts from "typescript";
import { TS } from "./ts";

export * as estree from "./ast-estree";

export type StaticValue = string | number | boolean | bigint | null | StaticValue[];

type Evaluation = Readonly<{ path: ReadonlySet<ts.Symbol>; budget: { nodesLeft: number } }>;

/** Reads static values, bindings and import origins of TypeScript nodes through one type checker. */
export class TypeScriptSymbolResolver {
  private readonly checker: ts.TypeChecker;

  constructor(checker: ts.TypeChecker) {
    this.checker = checker;
  }

  /**
   * Returns `UNRESOLVED` when the value isn't statically known, including cyclic initializers and
   * destructuring defaults whose source value is unknown.
   */
  getStaticValue(node: ts.Node | undefined): StaticValue | typeof UNRESOLVED {
    return this.evaluateStaticValue(node, {
      path: new Set(),
      budget: { nodesLeft: MAX_STATIC_NODES },
    });
  }

  /**
   * Returns the expression a variable is bound to, or `undefined` when it can't be resolved.
   * A destructuring default is returned only when the source is a literal known to lack that element.
   */
  findInitializer(identifier: ts.Identifier): ts.Expression | undefined {
    const resolved = this.resolveAliasedSymbol(this.getSymbol(identifier));

    for (const declaration of resolved?.declarations ?? []) {
      if (TS.isVariableDeclaration(declaration) && declaration.initializer) {
        return declaration.initializer;
      }

      if (TS.isBindingElement(declaration)) {
        return this.findBoundExpression(declaration);
      }
    }

    return undefined;
  }

  isImportedFrom(node: ts.Node, moduleName: string): boolean {
    const root = this.getRootIdentifier(node);

    if (!root) {
      return false;
    }

    return this.isSymbolImportedFrom(this.getSymbol(root), moduleName);
  }

  isSymbolImportedFrom(symbol: ts.Symbol | undefined, moduleName: string): boolean {
    return this.findExportName(symbol, moduleName) !== undefined;
  }

  /**
   * Returns the name a module exports the symbol under, or `undefined` when the symbol comes from
   * elsewhere. Follows local re-exports up to the module.
   */
  findExportName(symbol: ts.Symbol | undefined, moduleName: string): string | undefined {
    const hops = symbol === undefined ? [] : this.listAliasHops(symbol);
    return hops.map((hop) => this.findNameIn(hop, moduleName)).find((name) => name !== undefined);
  }

  /** Returns the variable, and not the property, for the name in `{ name }`. */
  getSymbol(node: ts.Node): ts.Symbol | undefined {
    return TS.isShorthandPropertyAssignment(node.parent) && node.parent.name === node
      ? this.checker.getShorthandAssignmentValueSymbol(node.parent)
      : this.checker.getSymbolAtLocation(node);
  }

  resolveAliasedSymbol(symbol: ts.Symbol | undefined): ts.Symbol | undefined {
    if (!symbol) {
      return undefined;
    }

    return symbol.flags & TS.SymbolFlags.Alias ? this.checker.getAliasedSymbol(symbol) : symbol;
  }

  unwrap(node: ts.Node): ts.Node {
    if (
      TS.isAsExpression(node) ||
      TS.isParenthesizedExpression(node) ||
      TS.isNonNullExpression(node) ||
      TS.isSatisfiesExpression(node) ||
      TS.isTypeAssertionExpression(node) ||
      TS.isAwaitExpression(node)
    ) {
      return this.unwrap(node.expression);
    }

    return node;
  }

  private getRootIdentifier(node: ts.Node): ts.Identifier | undefined {
    const expression = this.unwrap(node);

    if (TS.isIdentifier(expression)) {
      return expression;
    }

    if (TS.isPropertyAccessExpression(expression) || TS.isCallExpression(expression)) {
      return this.getRootIdentifier(expression.expression);
    }

    return undefined;
  }

  private evaluateStaticValue(
    node: ts.Node | undefined,
    evaluation: Evaluation,
  ): StaticValue | typeof UNRESOLVED {
    if (!node || evaluation.budget.nodesLeft === 0) {
      return UNRESOLVED;
    }

    evaluation.budget.nodesLeft--;

    const expression = this.unwrap(node);

    if (TS.isStringLiteralLike(expression)) {
      return expression.text;
    }

    if (TS.isNumericLiteral(expression)) {
      return Number(expression.text);
    }

    if (TS.isBigIntLiteral(expression)) {
      return BigInt(expression.text.replace(/n$/, ""));
    }

    if (expression.kind === TS.SyntaxKind.TrueKeyword) {
      return true;
    }

    if (expression.kind === TS.SyntaxKind.FalseKeyword) {
      return false;
    }

    if (expression.kind === TS.SyntaxKind.NullKeyword) {
      return null;
    }

    if (
      TS.isPrefixUnaryExpression(expression) &&
      expression.operator === TS.SyntaxKind.MinusToken
    ) {
      const operand = this.evaluateStaticValue(expression.operand, evaluation);

      if (typeof operand === "number" || typeof operand === "bigint") {
        return -operand;
      }

      return UNRESOLVED;
    }

    if (TS.isIdentifier(expression)) {
      const symbol = this.resolveAliasedSymbol(this.getSymbol(expression));

      if (!symbol || evaluation.path.has(symbol) || !this.isConstant(symbol)) {
        return UNRESOLVED;
      }

      const path = new Set(evaluation.path).add(symbol);
      return this.evaluateStaticValue(this.findInitializer(expression), { ...evaluation, path });
    }

    if (TS.isArrayLiteralExpression(expression)) {
      const values: StaticValue[] = [];

      for (const element of expression.elements) {
        if (TS.isSpreadElement(element)) {
          return UNRESOLVED;
        }

        const value = this.evaluateStaticValue(element, evaluation);

        if (value === UNRESOLVED) {
          return UNRESOLVED;
        }

        values.push(value);
      }

      return values;
    }

    return UNRESOLVED;
  }

  /** Returns the element's default only when its source is a literal known to lack a value for it. */
  private findBoundExpression(element: ts.BindingElement): ts.Expression | undefined {
    const bound = this.findBoundValue(element);
    return bound === ABSENT ? element.initializer : bound;
  }

  private findBoundValue(element: ts.BindingElement): ts.Expression | typeof ABSENT | undefined {
    const source = this.getBindingSource(element.parent);

    if (source === undefined || element.dotDotDotToken) {
      return undefined;
    }

    const literal = this.unwrap(source);

    if (TS.isObjectLiteralExpression(literal) && TS.isObjectBindingPattern(element.parent)) {
      return this.findPropertyValue(element, literal);
    }

    if (TS.isArrayLiteralExpression(literal) && TS.isArrayBindingPattern(element.parent)) {
      return this.findElementValue(literal, element.parent.elements.indexOf(element));
    }

    return undefined;
  }

  private getBindingSource(pattern: ts.BindingPattern): ts.Expression | undefined {
    const owner = pattern.parent;

    if (TS.isVariableDeclaration(owner)) {
      return owner.initializer;
    }

    return TS.isBindingElement(owner) ? this.findBoundExpression(owner) : undefined;
  }

  private findPropertyValue(
    element: ts.BindingElement,
    literal: ts.ObjectLiteralExpression,
  ): ts.Expression | typeof ABSENT | undefined {
    const propertyName = this.getPropertyName(element.propertyName ?? element.name);

    if (propertyName === undefined) {
      return undefined;
    }

    const writer = literal.properties.findLast((property) => {
      const name = property.name && this.getPropertyName(property.name);
      return name === undefined || name === propertyName;
    });

    if (writer === undefined) {
      return propertyName in Object.prototype ? undefined : ABSENT;
    }

    if (TS.isPropertyAssignment(writer) && this.getPropertyName(writer.name) === propertyName) {
      return writer.initializer;
    }

    return TS.isShorthandPropertyAssignment(writer) ? writer.name : undefined;
  }

  private findElementValue(
    literal: ts.ArrayLiteralExpression,
    index: number,
  ): ts.Expression | typeof ABSENT | undefined {
    if (literal.elements.slice(0, index + 1).some(TS.isSpreadElement)) {
      return undefined;
    }

    const value = literal.elements.at(index);
    return value === undefined || TS.isOmittedExpression(value) ? ABSENT : value;
  }

  private getPropertyName(node: ts.PropertyName | ts.BindingName): string | undefined {
    if (TS.isIdentifier(node) || TS.isPrivateIdentifier(node)) {
      return node.text;
    }

    if (TS.isStringLiteralLike(node) || TS.isNumericLiteral(node)) {
      return node.text;
    }

    return undefined;
  }

  private isConstant(symbol: ts.Symbol): boolean {
    return (symbol.declarations ?? []).every((declaration) => {
      return (TS.getCombinedNodeFlags(declaration) & TS.NodeFlags.Const) !== 0;
    });
  }

  private listAliasHops(symbol: ts.Symbol): ts.Symbol[] {
    const hops: ts.Symbol[] = [];
    let hop: ts.Symbol | undefined = symbol;

    while (hop !== undefined && !hops.includes(hop)) {
      hops.push(hop);
      const isAlias: boolean = (hop.flags & TS.SymbolFlags.Alias) !== 0;
      hop = isAlias ? this.checker.getImmediateAliasedSymbol(hop) : undefined;
    }

    return hops;
  }

  private findNameIn(symbol: ts.Symbol, moduleName: string): string | undefined {
    const declarations = symbol.declarations ?? [];

    const imported = declarations.find((declaration) => {
      const statement = TS.findAncestor(declaration, (node) => {
        return TS.isImportDeclaration(node) || TS.isExportDeclaration(node);
      });

      const specifier = statement?.moduleSpecifier;
      return specifier && TS.isStringLiteralLike(specifier) && specifier.text === moduleName;
    });

    if (imported !== undefined) {
      return this.getImportedName(imported);
    }

    const isOwn = declarations.some((declaration) => this.isDeclaredIn(declaration, moduleName));
    return isOwn ? symbol.name : undefined;
  }

  private getImportedName(declaration: ts.Declaration): string {
    if (TS.isImportSpecifier(declaration) || TS.isExportSpecifier(declaration)) {
      return (declaration.propertyName ?? declaration.name).text;
    }

    return TS.isImportClause(declaration) ? "default" : "*";
  }

  private isDeclaredIn(declaration: ts.Declaration, moduleName: string): boolean {
    const isInAmbientModule = TS.findAncestor(declaration, (node) => {
      return (
        TS.isModuleDeclaration(node) &&
        TS.isStringLiteral(node.name) &&
        node.name.text === moduleName
      );
    });

    const { fileName } = declaration.getSourceFile();
    return isInAmbientModule !== undefined || this.isPackageFile(fileName, moduleName);
  }

  private isPackageFile(fileName: string, moduleName: string): boolean {
    const [packagePath] = path
      .normalize(fileName)
      .split(`${path.sep}node_modules${path.sep}`)
      .slice(-1);

    return packagePath.startsWith(`${path.normalize(moduleName)}${path.sep}`);
  }
}

export function unwrap(params: { node: ts.Node }): ts.Node {
  const { node } = params;
  if (
    TS.isAsExpression(node) ||
    TS.isParenthesizedExpression(node) ||
    TS.isNonNullExpression(node) ||
    TS.isSatisfiesExpression(node) ||
    TS.isTypeAssertionExpression(node) ||
    TS.isAwaitExpression(node)
  ) {
    return unwrap({ node: node.expression });
  }

  return node;
}

export function getRootIdentifier(params: { node: ts.Node }): ts.Identifier | undefined {
  const node = unwrap(params);
  if (TS.isIdentifier(node)) return node;
  if (TS.isPropertyAccessExpression(node)) return getRootIdentifier({ node: node.expression });
  if (TS.isCallExpression(node)) return getRootIdentifier({ node: node.expression });
  return undefined;
}

export function isImportedFrom(params: {
  node: ts.Node;
  checker: ts.TypeChecker;
  moduleName: string;
}): boolean {
  const { node, checker, moduleName } = params;
  const root = getRootIdentifier({ node });
  if (!root) return false;
  return isSymbolImportedFrom({ checker, symbol: checker.getSymbolAtLocation(root), moduleName });
}

/** Also matches symbols declared under `node_modules/<moduleName>`, so re-exported imports resolve. */
export function isSymbolImportedFrom(params: {
  checker: ts.TypeChecker;
  symbol: ts.Symbol | undefined;
  moduleName: string;
}): boolean {
  const { checker, symbol, moduleName } = params;
  if (!symbol) return false;

  const candidates = getSymbolCandidates({ checker, symbol });

  if (candidates.some((candidate) => isImportedFromModule(candidate, moduleName))) {
    return true;
  }

  return candidates.some((candidate) =>
    (candidate.declarations ?? []).some((declaration) =>
      isPackageFile(declaration.getSourceFile().fileName, moduleName),
    ),
  );
}

/**
 * Returns `UNRESOLVED` when the value isn't statically known, including cyclic initializers and
 * destructuring defaults whose source value is unknown.
 */
export function getStaticValue(params: {
  node: ts.Node | undefined;
  checker: ts.TypeChecker;
}): StaticValue | typeof UNRESOLVED {
  return evaluateStaticValue(params.node, params.checker, new Set());
}

function evaluateStaticValue(
  node: ts.Node | undefined,
  checker: ts.TypeChecker,
  symbolsOnResolutionPath: Set<ts.Symbol>,
): StaticValue | typeof UNRESOLVED {
  if (!node) return UNRESOLVED;

  const expression = unwrap({ node });

  if (TS.isStringLiteralLike(expression)) return expression.text;
  if (TS.isNumericLiteral(expression)) return Number(expression.text);
  if (TS.isBigIntLiteral(expression)) return BigInt(expression.text.replace(/n$/, ""));
  if (expression.kind === TS.SyntaxKind.TrueKeyword) return true;
  if (expression.kind === TS.SyntaxKind.FalseKeyword) return false;
  if (expression.kind === TS.SyntaxKind.NullKeyword) return null;

  if (TS.isPrefixUnaryExpression(expression) && expression.operator === TS.SyntaxKind.MinusToken) {
    const operand = evaluateStaticValue(expression.operand, checker, symbolsOnResolutionPath);
    if (typeof operand === "number") return -operand;
    if (typeof operand === "bigint") return -operand;
    return UNRESOLVED;
  }

  if (TS.isIdentifier(expression)) {
    const symbol = resolveAliasedSymbol({
      checker,
      symbol: checker.getSymbolAtLocation(expression),
    });
    if (symbol && symbolsOnResolutionPath.has(symbol)) return UNRESOLVED;

    const initializer = findInitializer({ identifier: expression, checker });
    if (!initializer) return UNRESOLVED;

    return evaluateStaticValue(
      initializer,
      checker,
      symbol ? new Set(symbolsOnResolutionPath).add(symbol) : symbolsOnResolutionPath,
    );
  }

  if (TS.isArrayLiteralExpression(expression)) {
    const values: StaticValue[] = [];
    for (const element of expression.elements) {
      if (TS.isSpreadElement(element)) return UNRESOLVED;
      const value = evaluateStaticValue(element, checker, symbolsOnResolutionPath);
      if (value === UNRESOLVED) return UNRESOLVED;
      values.push(value);
    }
    return values;
  }

  return UNRESOLVED;
}

/**
 * Returns the expression a variable is bound to, or `undefined` when it can't be resolved.
 * A destructuring default is returned only when the source is a literal known to lack that element.
 */
export function findInitializer(params: {
  identifier: ts.Identifier;
  checker: ts.TypeChecker;
}): ts.Expression | undefined {
  const { identifier, checker } = params;
  const resolved = resolveAliasedSymbol({
    checker,
    symbol: checker.getSymbolAtLocation(identifier),
  });

  for (const declaration of resolved?.declarations ?? []) {
    if (TS.isVariableDeclaration(declaration) && declaration.initializer) {
      return declaration.initializer;
    }

    if (TS.isBindingElement(declaration)) {
      const bound = getBindingInitializer({ element: declaration });
      if (bound) return bound;
      if (declaration.initializer && isBoundValueAbsent(declaration)) {
        return declaration.initializer;
      }
    }
  }

  return undefined;
}

export function getBindingInitializer(params: {
  element: ts.BindingElement;
}): ts.Expression | undefined {
  const { element } = params;
  if (element.dotDotDotToken) return undefined;

  const source = getBindingSource(element.parent);
  if (!source) return undefined;

  if (TS.isObjectBindingPattern(element.parent)) {
    return resolveObjectBindingElementInitializer(element, source);
  }

  if (TS.isArrayBindingPattern(element.parent)) {
    return resolveArrayBindingElementInitializer(element, source);
  }

  return undefined;
}

export function getMethodName(params: { node: ts.Node }): string | undefined {
  const current = unwrap(params);

  if (TS.isPropertyAccessExpression(current)) return current.name.text;
  if (TS.isCallExpression(current) && TS.isPropertyAccessExpression(current.expression)) {
    return current.expression.name.text;
  }

  return undefined;
}

export function getStringLiterals(params: { nodes: readonly ts.Node[] }): string[] | undefined {
  const parts: string[] = [];

  for (const node of params.nodes) {
    if (!TS.isStringLiteralLike(node)) return undefined;
    parts.push(node.text);
  }

  return parts;
}

function getBindingSource(pattern: ts.BindingPattern): ts.Expression | undefined {
  const owner = pattern.parent;

  if (TS.isVariableDeclaration(owner)) return owner.initializer;
  if (TS.isBindingElement(owner)) return getBindingInitializer({ element: owner });

  return undefined;
}

function isBoundValueAbsent(element: ts.BindingElement): boolean {
  if (element.dotDotDotToken) return false;

  const source = getBindingSource(element.parent);
  if (!source) return false;

  const literal = unwrap({ node: source });

  if (TS.isObjectBindingPattern(element.parent)) {
    return isPropertyAbsentFromObjectLiteral(element, literal);
  }

  if (TS.isArrayBindingPattern(element.parent)) {
    return isElementAbsentFromArrayLiteral(element, literal);
  }

  return false;
}

function isPropertyAbsentFromObjectLiteral(element: ts.BindingElement, source: ts.Node): boolean {
  if (!TS.isObjectLiteralExpression(source)) return false;

  const propertyName = getPropertyName({ node: element.propertyName ?? element.name });
  if (!propertyName) return false;

  return source.properties.every((property) => {
    if (!property.name) return false;
    const name = getPropertyName({ node: property.name });
    return name !== undefined && name !== propertyName;
  });
}

function isElementAbsentFromArrayLiteral(element: ts.BindingElement, source: ts.Node): boolean {
  if (!TS.isArrayLiteralExpression(source)) return false;

  const index = element.parent.elements.indexOf(element);
  if (index < 0) return false;

  if (source.elements.some(TS.isSpreadElement)) return false;

  const value = source.elements[index];
  return value === undefined || TS.isOmittedExpression(value);
}

function resolveObjectBindingElementInitializer(
  element: ts.BindingElement,
  source: ts.Expression,
): ts.Expression | undefined {
  if (!TS.isObjectLiteralExpression(source)) return undefined;

  const propertyName = getPropertyName({ node: element.propertyName ?? element.name });
  if (!propertyName) return undefined;

  const property = source.properties.find(
    (candidate): candidate is ts.PropertyAssignment | ts.ShorthandPropertyAssignment =>
      (TS.isPropertyAssignment(candidate) || TS.isShorthandPropertyAssignment(candidate)) &&
      getPropertyName({ node: candidate.name }) === propertyName,
  );

  if (!property) return undefined;
  return TS.isPropertyAssignment(property) ? property.initializer : property.name;
}

function resolveArrayBindingElementInitializer(
  element: ts.BindingElement,
  source: ts.Expression,
): ts.Expression | undefined {
  if (!TS.isArrayLiteralExpression(source)) return undefined;

  const index = element.parent.elements.indexOf(element);
  if (index < 0) return undefined;

  const value = source.elements[index];
  return value && !TS.isOmittedExpression(value) && !TS.isSpreadElement(value) ? value : undefined;
}

export function getPropertyName(params: {
  node: ts.PropertyName | ts.BindingName;
}): string | undefined {
  const { node } = params;
  if (TS.isIdentifier(node) || TS.isPrivateIdentifier(node)) return node.text;
  if (TS.isStringLiteralLike(node) || TS.isNumericLiteral(node)) return node.text;
  return undefined;
}

export function getMemberNames(params: { node: ts.Node }): string[] {
  const expression = unwrap(params);

  if (TS.isIdentifier(expression)) return [expression.text];
  if (TS.isPropertyAccessExpression(expression)) {
    return [...getMemberNames({ node: expression.expression }), expression.name.text];
  }

  return [];
}

export function resolveAliasedSymbol(params: {
  checker: ts.TypeChecker;
  symbol: ts.Symbol | undefined;
}): ts.Symbol | undefined {
  const { checker, symbol } = params;
  if (!symbol) return undefined;
  return symbol.flags & TS.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
}

export function getSymbolCandidates(params: {
  checker: ts.TypeChecker;
  symbol: ts.Symbol;
}): ts.Symbol[] {
  const { symbol } = params;
  const resolved = resolveAliasedSymbol(params);
  return resolved === undefined || resolved === symbol ? [symbol] : [symbol, resolved];
}

function isImportedFromModule(symbol: ts.Symbol, moduleName: string): boolean {
  return (symbol.declarations ?? []).some((declaration) => {
    let current: ts.Node | undefined = declaration;
    while (current && !TS.isImportDeclaration(current)) current = current.parent;

    return (
      current?.moduleSpecifier !== undefined &&
      TS.isStringLiteralLike(current.moduleSpecifier) &&
      current.moduleSpecifier.text === moduleName
    );
  });
}

function isPackageFile(fileName: string, moduleName: string): boolean {
  const parts = path.normalize(fileName).split(path.sep);
  const segments = moduleName.split("/");
  for (let i = 0; i <= parts.length - segments.length - 1; i++) {
    if (parts[i] === "node_modules" && segments.every((seg, j) => parts[i + 1 + j] === seg)) {
      return true;
    }
  }
  return false;
}

const MAX_STATIC_NODES = 10_000;
const ABSENT = Symbol("absent");

export const UNRESOLVED = Symbol("unresolved");
