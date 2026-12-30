import { ast, typescript } from "@ts-safeql/plugin-utils";
import type * as ts from "typescript";
import { listCalls, type MethodCall } from "./builder-chain";
import type { BuilderCall, QueryBuilderRuntime } from "./query-builder-runtime";

type SqlBuilder = (builder: unknown) => string;

type ValueBuilder = (builder: unknown) => string | number;

type FunctionBody = { steps: ts.Expression[]; result: ts.Expression };

/** What the names in a function stand for. */
type Scope = {
  builder?: ts.Symbol;
  values: ReadonlyMap<ts.Symbol, ValueBuilder>;
  functions: readonly ts.FunctionLikeDeclaration[];
};

type ScopedFunction = { declaration: ts.FunctionLikeDeclaration; scope: Scope };

const EMPTY_SCOPE: Scope = { values: new Map(), functions: [] };

/** Reads the SQL that an expression has, or that a function returns. */
export class SqlReader {
  constructor(
    private readonly symbols: ast.TypeScriptSymbolResolver,
    private readonly runtime: QueryBuilderRuntime,
    private readonly readCalls: (chain: MethodCall[]) => BuilderCall[] | undefined,
  ) {}

  /** Returns the SQL of a string, a template, or a call such as `isActive("m")`, if it is known. */
  readText(node: ts.Node): string | undefined {
    return this.readValue(node, EMPTY_SCOPE)?.(undefined).toString();
  }

  /**
   * Reads a condition such as `(qb) => { qb.setParameters({ age }); return "m.age > :age"; }`.
   * Returns a function that does the same for TypeORM, or `undefined` when its SQL isn't known.
   */
  readFunction(node: ts.Node): SqlBuilder | undefined {
    const condition = this.findFunction(node, EMPTY_SCOPE);
    const body = condition && readBody(condition.declaration);

    if (condition === undefined || body === undefined) {
      return undefined;
    }

    const parameter = condition.declaration.parameters.at(0);
    const scope = {
      ...condition.scope,
      builder: parameter && this.symbols.getSymbol(parameter.name),
    };
    const steps = body.steps.map((step) => this.readChain(step, scope));
    const getSql = this.readValue(body.result, scope);

    if (getSql === undefined || !steps.every((step) => step !== undefined)) {
      return undefined;
    }

    return (queryBuilder) => {
      steps.forEach((step) => step(queryBuilder));
      return String(getSql(queryBuilder));
    };
  }

  /** Follows a name to its function, and a call such as `isAdult(18)` to the function it returns. */
  private findFunction(node: ts.Node, scope: Scope): ScopedFunction | undefined {
    const expression = this.symbols.unwrap(node);

    if (typescript.isArrowFunction(expression) || typescript.isFunctionExpression(expression)) {
      return { declaration: expression, scope };
    }

    if (typescript.isCallExpression(expression)) {
      const called = this.readCall(expression, scope);
      return called && this.findFunction(called.result, called.scope);
    }

    const declaration = this.findDeclaration(expression);

    if (
      declaration &&
      (typescript.isFunctionDeclaration(declaration) || typescript.isMethodDeclaration(declaration))
    ) {
      return { declaration, scope };
    }

    const value = declaration && findConstantValue(declaration);
    return value && this.findFunction(value, scope);
  }

  /** Returns what a call returns, with the arguments as the values of the parameters. */
  private readCall(
    call: ts.CallExpression,
    scope: Scope,
  ): { result: ts.Expression; scope: Scope } | undefined {
    const called = this.findFunction(call.expression, scope);
    const body = called && readBody(called.declaration);

    if (called === undefined || body === undefined || body.steps.length > 0) {
      return undefined;
    }

    const { declaration } = called;

    if (scope.functions.includes(declaration)) {
      return undefined;
    }

    const values = declaration.parameters.flatMap((parameter, index) => {
      const symbol = this.symbols.getSymbol(parameter.name);
      const argument = call.arguments.at(index) ?? parameter.initializer;
      const value =
        argument && !parameter.dotDotDotToken ? this.readValue(argument, scope) : undefined;
      return symbol && value ? [[symbol, value] as const] : [];
    });

    return {
      result: body.result,
      scope: {
        ...called.scope,
        values: new Map([...called.scope.values, ...values]),
        functions: [...scope.functions, declaration],
      },
    };
  }

  private findDeclaration(node: ts.Node): ts.Declaration | undefined {
    const name = typescript.isPropertyAccessExpression(node) ? node.name : node;
    return this.symbols.resolveAliasedSymbol(this.symbols.getSymbol(name))?.valueDeclaration;
  }

  private readValue(node: ts.Node, scope: Scope): ValueBuilder | undefined {
    const expression = this.symbols.unwrap(node);
    const known = this.symbols.getStaticValue(expression);

    if (typeof known === "string" || typeof known === "number") {
      return () => known;
    }

    if (typescript.isTemplateExpression(expression)) {
      const parts = expression.templateSpans.map((span) => this.readValue(span.expression, scope));
      const texts = expression.templateSpans.map((span) => span.literal.text);

      return parts.every((part) => part !== undefined)
        ? (queryBuilder) => {
            const rest = parts.map((part, index) => `${part(queryBuilder)}${texts[index]}`);
            return expression.head.text + rest.join("");
          }
        : undefined;
    }

    if (
      typescript.isBinaryExpression(expression) &&
      expression.operatorToken.kind === typescript.SyntaxKind.PlusToken
    ) {
      const left = this.readValue(expression.left, scope);
      const right = this.readValue(expression.right, scope);
      return left && right && ((queryBuilder) => add(left(queryBuilder), right(queryBuilder)));
    }

    if (typescript.isPropertyAccessExpression(expression)) {
      return expression.name.text === "alias" && this.isBuilder(expression.expression, scope)
        ? (queryBuilder) => this.runtime.getAlias(queryBuilder)
        : undefined;
    }

    if (typescript.isIdentifier(expression)) {
      const symbol = this.symbols.getSymbol(expression);
      const declaration = this.findDeclaration(expression);
      const value = declaration && findConstantValue(declaration);
      return (symbol && scope.values.get(symbol)) ?? (value && this.readValue(value, scope));
    }

    const query = this.readChain(expression, scope, "getQuery");

    if (query) {
      return (queryBuilder) => String(query(queryBuilder));
    }

    const called = typescript.isCallExpression(expression)
      ? this.readCall(expression, scope)
      : undefined;

    return called && this.readValue(called.result, called.scope);
  }

  /** Reads calls on the builder that the function gets, such as `qb.setParameter("age", 18)`. */
  private readChain(
    node: ts.Node,
    scope: Scope,
    lastMethod?: string,
  ): ((builder: unknown) => unknown) | undefined {
    const chain = listCalls(node, this.symbols, ({ receiver }) => this.isBuilder(receiver, scope));
    const isWanted = lastMethod === undefined || chain?.at(-1)?.name.text === lastMethod;
    const calls = chain && isWanted ? this.readCalls(chain) : undefined;
    return calls && ((queryBuilder) => this.runtime.run(queryBuilder, calls));
  }

  private isBuilder(node: ts.Expression, { builder }: Scope): boolean {
    return builder !== undefined && this.symbols.getSymbol(node) === builder;
  }
}

function add(left: string | number, right: string | number): string | number {
  return typeof left === "number" && typeof right === "number" ? left + right : `${left}${right}`;
}

/** Returns what a function runs and then returns, or `undefined` when it has a branch or a loop. */
function readBody({ body }: ts.FunctionLikeDeclaration): FunctionBody | undefined {
  if (body === undefined || !typescript.isBlock(body)) {
    return body && { steps: [], result: body };
  }

  const last = body.statements.at(-1);
  const before = body.statements.slice(0, -1).filter((statement) => !isConstant(statement));
  const steps = before.filter(typescript.isExpressionStatement);

  return last &&
    typescript.isReturnStatement(last) &&
    last.expression &&
    steps.length === before.length
    ? { steps: steps.map(({ expression }) => expression), result: last.expression }
    : undefined;
}

function isConstant(statement: ts.Statement): boolean {
  return typescript.isVariableStatement(statement) && isConst(statement.declarationList);
}

function isConst(node: ts.VariableDeclarationList | ts.VariableDeclaration): boolean {
  return (typescript.getCombinedNodeFlags(node) & typescript.NodeFlags.Const) !== 0;
}

function isReadonly(node: ts.PropertyDeclaration): boolean {
  return (typescript.getCombinedModifierFlags(node) & typescript.ModifierFlags.Readonly) !== 0;
}

/** Returns the value of a `const`, of a `readonly` field of a class, or of a property of an object. */
function findConstantValue(declaration: ts.Declaration): ts.Expression | undefined {
  if (typescript.isShorthandPropertyAssignment(declaration)) {
    return declaration.name;
  }

  const isKnown =
    typescript.isPropertyAssignment(declaration) ||
    (typescript.isPropertyDeclaration(declaration) && isReadonly(declaration)) ||
    (typescript.isVariableDeclaration(declaration) && isConst(declaration));

  return isKnown ? declaration.initializer : undefined;
}
