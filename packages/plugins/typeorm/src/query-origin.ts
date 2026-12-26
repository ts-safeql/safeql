import { ast, type EntityClass, typescript as TS } from "@ts-safeql/plugin-utils";
import type * as ts from "typescript";

export type DataSourceName = Readonly<{ text: string; value?: string }>;

export type Injection = Readonly<{ name?: DataSourceName }>;

export type QueryOrigin = Readonly<{
  names: readonly DataSourceName[];
  injection?: Injection;
  entity?: EntityClass;
}>;

type Step = Readonly<{ injection?: Injection }>;

type DataSourceOwner = ts.ParameterDeclaration | ts.PropertyDeclaration;

export class QueryOriginReader {
  private readonly checker: ts.TypeChecker;
  private readonly symbols: ast.TypeScriptSymbolResolver;

  constructor(checker: ts.TypeChecker) {
    this.checker = checker;
    this.symbols = new ast.TypeScriptSymbolResolver(checker);
  }

  read(query: ts.Node): QueryOrigin[] {
    return this.findRunner(query).map((runner) => {
      return {
        ...this.readStep(runner),
        names: this.listNames(runner),
        entity: this.findEntity(runner),
      };
    });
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

    if (TS.isPropertyAccessExpression(node) || TS.isIdentifier(node)) {
      return this.readDeclaration(node);
    }

    return {};
  }

  private readDeclaration(node: ts.PropertyAccessExpression | ts.Identifier): Step {
    const name = TS.isIdentifier(node) ? node : node.name;
    const declaration = this.findSymbol(name)?.valueDeclaration;

    if (declaration === undefined || !isDataSourceOwner(declaration)) {
      return {};
    }

    const decorator = this.findDecorator(declaration);
    return decorator ? { injection: this.readInjection(decorator) } : {};
  }

  private readInjection({ expression, arguments: args }: ts.CallExpression): Injection {
    const position = NAME_POSITIONS.get(expression.getText()) ?? 0;
    const name = args.at(position);
    return { name: name && this.toName(name) };
  }

  private findDecorator(owner: DataSourceOwner): ts.CallExpression | undefined {
    return TS.getDecorators(owner)
      ?.map(({ expression }) => expression)
      .filter(isInjection)
      .find(({ expression }) => expression.getText() !== "Inject" || this.isDataSource(owner));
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

  private isDataSource(node: ts.Node): boolean {
    return this.isTypeormSymbol(this.readType(node).getProperty("query"));
  }

  private readType(node: ts.Node): ts.Type {
    return this.checker.getNonNullableType(this.checker.getTypeAtLocation(node));
  }

  private findEntity(node: ts.Expression): EntityClass | undefined {
    const create = this.readType(node).getProperty("create");

    if (create === undefined) {
      return undefined;
    }

    const [signature] = this.checker.getTypeOfSymbolAtLocation(create, node).getCallSignatures();
    return toEntityClass(signature?.getReturnType().getSymbol());
  }

  private findSymbol(node: ts.Node): ts.Symbol | undefined {
    return this.symbols.resolveAliasedSymbol(this.symbols.getSymbol(node));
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
]);

function isInjection(node: ts.Expression): node is ts.CallExpression {
  return TS.isCallExpression(node) && NAME_POSITIONS.has(node.expression.getText());
}

function toEntityClass(symbol: ts.Symbol | undefined): EntityClass | undefined {
  const declaration = symbol?.valueDeclaration;

  return declaration && TS.isClassDeclaration(declaration) && declaration.name
    ? { name: declaration.name.text, file: declaration.getSourceFile().fileName }
    : undefined;
}
