import { ast, type EntityClass, typescript as TS } from "@ts-safeql/plugin-utils";
import type * as ts from "typescript";

export type DataSourceName = Readonly<{ text: string; value?: string }>;

export type Injection = Readonly<{ name?: DataSourceName; entity?: EntityClass }>;

export type QueryOrigin = Readonly<{
  names: readonly DataSourceName[];
  injection?: Injection;
  entity?: EntityClass;
  classInjections: readonly Injection[];
}>;

type Step = Readonly<{
  names?: readonly DataSourceName[];
  injection?: Injection;
  next?: readonly ts.Expression[];
}>;

type DataSourceOwner = ts.ParameterDeclaration | ts.PropertyDeclaration;

export class QueryOriginReader {
  private readonly checker: ts.TypeChecker;
  private readonly symbols: ast.TypeScriptSymbolResolver;
  private readonly known = new Map<ts.Expression, QueryOrigin[]>();

  constructor(checker: ts.TypeChecker) {
    this.checker = checker;
    this.symbols = new ast.TypeScriptSymbolResolver(checker);
  }

  read(query: ts.Node): QueryOrigin[] {
    return this.findRunner(query).flatMap((runner) => this.listOrigins(runner));
  }

  private listOrigins(node: ts.Expression): QueryOrigin[] {
    const found = this.known.get(node);

    if (found !== undefined) {
      return found;
    }

    this.known.set(node, []);
    const { next = [], names = [], injection } = this.readStep(node);
    const ahead = next.flatMap((expression) => this.listOrigins(expression));

    const origins: QueryOrigin[] =
      ahead.length > 0 ? ahead : [{ names: [], classInjections: this.listClassInjections(node) }];

    const result = origins.map((origin) => ({
      ...origin,
      names: [...names, ...origin.names],
      injection: injection ?? origin.injection,
      entity: this.findEntity(node) ?? origin.entity,
    }));

    this.known.set(node, result);
    return result;
  }

  private findRunner(query: ts.Node): ts.Expression[] {
    if (TS.isCallExpression(query)) {
      return findObject(query.expression);
    }

    if (TS.isTaggedTemplateExpression(query) && this.isTypeormMember(query.tag)) {
      return findObject(query.tag);
    }

    const argument = TS.findAncestor(query, (node) => {
      return TS.isStatement(node) ? "quit" : isMethodArgument(node);
    });

    return argument && TS.isCallExpression(argument.parent)
      ? findObject(argument.parent.expression)
      : [];
  }

  private readStep(expression: ts.Expression): Step {
    const node = this.symbols.unwrap(expression);

    if (node.kind === TS.SyntaxKind.ThisKeyword) {
      return this.readThis(node);
    }

    if (TS.isConditionalExpression(node)) {
      return { next: [node.whenTrue, node.whenFalse] };
    }

    if (TS.isBinaryExpression(node) && isFallback(node.operatorToken)) {
      return { next: [node.left, node.right] };
    }

    if (TS.isNewExpression(node)) {
      const next = this.findDataSource(node.arguments);
      return next.length > 0 ? { next } : this.readClassOf(node);
    }

    if (TS.isCallExpression(node)) {
      return this.readCall(node);
    }

    if (TS.isPropertyAccessExpression(node) && this.isTypeormMember(node)) {
      return { next: [node.expression] };
    }

    if (TS.isPropertyAccessExpression(node) || TS.isIdentifier(node)) {
      const { names = [], ...step } = this.readDeclaration(node);
      return { ...step, names: [...this.listNames(node), ...names] };
    }

    return { names: this.listNames(node) };
  }

  private readCall(call: ts.CallExpression): Step {
    const token = call.arguments.find(isInjection);

    if (token !== undefined) {
      return { injection: this.readInjection(token) };
    }

    if (this.isTypeormMember(call.expression)) {
      return { next: findObject(call.expression) };
    }

    const next = this.findDataSource(call.arguments);
    const step = next.length > 0 ? { next } : this.readClassOf(call);
    return { names: this.listNames(call), ...step };
  }

  private readThis(node: ts.Node): Step {
    const owner = TS.findAncestor(node, (ancestor) => {
      return (
        TS.isClassLike(ancestor) ||
        (!TS.isArrowFunction(ancestor) && this.isTypeormArgument(ancestor))
      );
    });

    if (owner === undefined) {
      return {};
    }

    return TS.isClassLike(owner) ? this.readClass(owner) : this.readTypeormCall(owner);
  }

  private readDeclaration(node: ts.PropertyAccessExpression | ts.Identifier): Step {
    const name = TS.isIdentifier(node) ? node : node.name;
    const symbol = this.findSymbol(name);
    const declaration = symbol?.valueDeclaration;

    if (symbol === undefined || declaration === undefined) {
      return {};
    }

    if (TS.isBindingElement(declaration)) {
      const { next = [], ...step } = this.readBinding(declaration);
      return { ...step, next: [...next, ...this.listLaterValues(symbol, node)] };
    }

    if (!isDataSourceOwner(declaration) && !TS.isVariableDeclaration(declaration)) {
      return this.readClassOf(node);
    }

    const decorator = isDataSourceOwner(declaration) ? this.findDecorator(declaration) : undefined;

    if (decorator !== undefined) {
      return { injection: this.readInjection(decorator) };
    }

    if (TS.isParameter(declaration) && this.isTypeormArgument(declaration.parent)) {
      return this.readTypeormCall(declaration.parent);
    }

    const { initializer } = declaration;
    const assigned = this.listLaterValues(symbol, node);
    const next = initializer ? [initializer, ...assigned] : assigned;
    return next.length > 0 ? { next } : this.readClassOf(node);
  }

  private readBinding(element: ts.BindingElement): Step {
    const { propertyName, initializer, parent } = element;

    const { names = [], next = [] } = TS.isBindingElement(parent.parent)
      ? this.readBinding(parent.parent)
      : { next: parent.parent.initializer ? [parent.parent.initializer] : [] };

    return {
      names: [...(propertyName ? [{ text: propertyName.getText() }] : []), ...names],
      next: initializer ? [...next, initializer] : next,
    };
  }

  private readInjection({ expression, arguments: args }: ts.CallExpression): Injection {
    const position = NAME_POSITIONS.get(expression.getText()) ?? 0;
    const name = args.at(position);
    const [entity] = args;

    return {
      name: name && this.toName(name),
      entity: position > 0 ? this.toEntity(entity) : undefined,
    };
  }

  private readClassOf(node: ts.Expression): Step {
    const declaration = this.readType(node).getSymbol()?.valueDeclaration;
    return declaration && TS.isClassDeclaration(declaration) ? this.readClass(declaration) : {};
  }

  private readClass(node: ts.ClassLikeDeclaration): Step {
    const constructor = node.members.find(TS.isConstructorDeclaration);

    const superCall = constructor?.body?.statements
      .filter(TS.isExpressionStatement)
      .map(({ expression }) => expression)
      .find(isSuperCall);

    const next = this.findDataSource(superCall?.arguments);

    if (next.length > 0) {
      return { next };
    }

    const [injection, ...others] = this.listInjections(node);
    return others.length === 0 ? { injection } : {};
  }

  private listClassInjections(expression: ts.Expression): Injection[] {
    const root = this.findRoot(expression);
    const isThis = root.kind === TS.SyntaxKind.ThisKeyword;
    const declaration = isThis ? root : this.findSymbol(root)?.valueDeclaration;
    const owner = TS.findAncestor(declaration, TS.isClassLike);
    return owner === undefined ? [] : this.listInjections(owner);
  }

  private listInjections(node: ts.ClassLikeDeclaration): Injection[] {
    const constructor = node.members.find(TS.isConstructorDeclaration);
    const owners = [...(constructor?.parameters ?? []), ...node.members].filter(isDataSourceOwner);

    return owners.flatMap((owner) => {
      const decorator = this.findDecorator(owner);
      return decorator === undefined ? [] : [this.readInjection(decorator)];
    });
  }

  private findDecorator(owner: DataSourceOwner): ts.CallExpression | undefined {
    return TS.getDecorators(owner)
      ?.map(({ expression }) => expression)
      .filter(isInjection)
      .find(({ expression }) => expression.getText() !== "Inject" || this.isDataSource(owner));
  }

  private findRoot(expression: ts.Expression): ts.Node {
    const node = this.symbols.unwrap(expression);

    return TS.isPropertyAccessExpression(node) ||
      TS.isElementAccessExpression(node) ||
      TS.isCallExpression(node)
      ? this.findRoot(node.expression)
      : node;
  }

  private listNames(expression: ts.Node): DataSourceName[] {
    const node = this.symbols.unwrap(expression);

    if (TS.isIdentifier(node)) {
      return [{ text: node.text }];
    }

    if (TS.isPropertyAccessExpression(node)) {
      return [{ text: node.name.text }, ...this.listNames(node.expression)];
    }

    if (TS.isElementAccessExpression(node)) {
      return [...this.listKeys([node.argumentExpression]), ...this.listNames(node.expression)];
    }

    if (TS.isCallExpression(node)) {
      return [...this.listKeys(node.arguments), ...this.listNames(node.expression)];
    }

    return [];
  }

  private listKeys(expressions: readonly ts.Expression[]): DataSourceName[] {
    return expressions
      .filter((each) => this.checker.getTypeAtLocation(each).flags & TS.TypeFlags.StringLike)
      .map((each) => this.toName(each));
  }

  private toName(expression: ts.Expression): DataSourceName {
    const type = this.checker.getTypeAtLocation(expression);
    return { text: expression.getText(), value: type.isStringLiteral() ? type.value : undefined };
  }

  private readTypeormCall({ parent }: ts.Node): Step {
    return TS.isCallExpression(parent) ? { next: findObject(parent.expression) } : {};
  }

  private findDataSource(args: readonly ts.Expression[] | undefined): ts.Expression[] {
    return (args ?? []).filter((argument) => this.isDataSource(argument));
  }

  private isDataSource(node: ts.Node): boolean {
    return this.isTypeormSymbol(this.readType(node).getProperty("query"));
  }

  private readType(node: ts.Node): ts.Type {
    return this.checker.getNonNullableType(this.checker.getTypeAtLocation(node));
  }

  private listLaterValues(symbol: ts.Symbol, node: ts.Node): ts.Expression[] {
    const { valueDeclaration } = symbol;

    const isConstant =
      valueDeclaration && TS.getCombinedNodeFlags(valueDeclaration) & TS.NodeFlags.Const;

    return isConstant ? [] : this.listAssignedValues(symbol, node.getSourceFile());
  }

  private listAssignedValues(symbol: ts.Symbol, node: ts.Node): ts.Expression[] {
    const isAssignment =
      TS.isBinaryExpression(node) &&
      node.operatorToken.kind === TS.SyntaxKind.EqualsToken &&
      this.findSymbol(node.left) === symbol;

    const children: ts.Node[] = [];
    TS.forEachChild(node, (child) => void children.push(child));
    const nested = children.flatMap((child) => this.listAssignedValues(symbol, child));
    return isAssignment ? [node.right, ...nested] : nested;
  }

  private findEntity(node: ts.Expression): EntityClass | undefined {
    const create = this.readType(node).getProperty("create");

    if (create === undefined || !this.isTypeormSymbol(create)) {
      return undefined;
    }

    const [signature] = this.checker.getTypeOfSymbolAtLocation(create, node).getCallSignatures();
    return toEntityClass(signature?.getReturnType().getSymbol());
  }

  private toEntity(node: ts.Expression | undefined): EntityClass | undefined {
    return node && toEntityClass(this.findSymbol(node));
  }

  private findSymbol(node: ts.Node): ts.Symbol | undefined {
    return this.symbols.resolveAliasedSymbol(this.symbols.getSymbol(node));
  }

  private isTypeormArgument(node: ts.Node): boolean {
    const isArgument =
      TS.isObjectLiteralExpression(node) ||
      TS.isArrowFunction(node) ||
      TS.isFunctionExpression(node);

    return (
      isArgument &&
      isMethodArgument(node) &&
      TS.isCallExpression(node.parent) &&
      this.isTypeormMember(node.parent.expression)
    );
  }

  private isTypeormMember(node: ts.Node): boolean {
    return (
      TS.isPropertyAccessExpression(node) &&
      this.isTypeormSymbol(this.checker.getSymbolAtLocation(node.name))
    );
  }

  private isTypeormSymbol(symbol: ts.Symbol | undefined): boolean {
    return this.symbols.isSymbolImportedFrom(symbol, "typeorm");
  }
}

function findObject(callee: ts.Expression): ts.Expression[] {
  return TS.isPropertyAccessExpression(callee) ? [callee.expression] : [];
}

function isFallback({ kind }: ts.BinaryOperatorToken): boolean {
  return kind === TS.SyntaxKind.QuestionQuestionToken || kind === TS.SyntaxKind.BarBarToken;
}

function isMethodArgument(node: ts.Node): boolean {
  const { parent } = node;

  return (
    TS.isCallExpression(parent) &&
    parent.expression !== node &&
    TS.isPropertyAccessExpression(parent.expression)
  );
}

function isDataSourceOwner(node: ts.Node): node is DataSourceOwner {
  return TS.isParameter(node) || TS.isPropertyDeclaration(node);
}

const NAME_POSITIONS = new Map([
  ["Inject", 0],
  ["InjectDataSource", 0],
  ["InjectEntityManager", 0],
  ["InjectRepository", 1],
  ["getDataSourceToken", 0],
  ["getEntityManagerToken", 0],
  ["getRepositoryToken", 1],
]);

function isInjection(node: ts.Expression): node is ts.CallExpression {
  return TS.isCallExpression(node) && NAME_POSITIONS.has(node.expression.getText());
}

function isSuperCall(node: ts.Expression): node is ts.CallExpression {
  return TS.isCallExpression(node) && node.expression.kind === TS.SyntaxKind.SuperKeyword;
}

function toEntityClass(symbol: ts.Symbol | undefined): EntityClass | undefined {
  const declaration = symbol?.valueDeclaration;

  return declaration && TS.isClassDeclaration(declaration) && declaration.name
    ? { name: declaration.name.text, file: declaration.getSourceFile().fileName }
    : undefined;
}
