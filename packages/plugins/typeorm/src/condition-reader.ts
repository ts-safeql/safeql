import { ast, typescript } from "@ts-safeql/plugin-utils";
import type * as ts from "typescript";
import { listCalls, type MethodCall } from "./builder-chain";
import type { BuilderCall, QueryBuilderRuntime } from "./query-builder-runtime";

type SqlBuilder = (builder: unknown) => string;

type FunctionBody = { steps: ts.Expression[]; result: ts.Expression };

/** Reads a condition such as `(qb) => { qb.setParameters({ age }); return "m.age > :age"; }`. */
export class ConditionReader {
  constructor(
    private readonly symbols: ast.TypeScriptSymbolResolver,
    private readonly runtime: QueryBuilderRuntime,
    private readonly readCalls: (chain: MethodCall[]) => BuilderCall[] | undefined,
  ) {}

  /** Returns a function that does the same for TypeORM, or `undefined` when its SQL isn't known. */
  read(node: ts.Node): SqlBuilder | undefined {
    const condition = this.findFunction(node);
    const body = condition && readBody(condition);

    if (condition === undefined || body === undefined) {
      return undefined;
    }

    const parameter = condition.parameters.at(0);
    const builder = parameter && this.symbols.getSymbol(parameter.name);
    const steps = body.steps.map((step) => this.readChain(step, builder));
    const toSql = this.readSql(body.result, builder);

    if (toSql === undefined || !steps.every((step) => step !== undefined)) {
      return undefined;
    }

    return (queryBuilder) => {
      steps.forEach((step) => step(queryBuilder));
      return toSql(queryBuilder);
    };
  }

  /** Follows a name to its function, and a call such as `isAdult(18)` to the function it returns. */
  private findFunction(node: ts.Node): ts.FunctionLikeDeclaration | undefined {
    const expression = this.symbols.unwrap(node);

    if (typescript.isArrowFunction(expression) || typescript.isFunctionExpression(expression)) {
      return expression;
    }

    if (typescript.isCallExpression(expression)) {
      const called = this.findFunction(expression.expression);
      const body = called && readBody(called);
      return body?.steps.length === 0 ? this.findFunction(body.result) : undefined;
    }

    const declaration = this.findDeclaration(expression);

    if (
      declaration &&
      (typescript.isFunctionDeclaration(declaration) || typescript.isMethodDeclaration(declaration))
    ) {
      return declaration;
    }

    const value = declaration && findConstantValue(declaration);
    return value && this.findFunction(value);
  }

  private findDeclaration(node: ts.Node): ts.Declaration | undefined {
    const name = typescript.isPropertyAccessExpression(node) ? node.name : node;
    return this.symbols.resolveAliasedSymbol(this.symbols.getSymbol(name))?.valueDeclaration;
  }

  private readSql(node: ts.Expression, builder: ts.Symbol | undefined): SqlBuilder | undefined {
    const expression = this.symbols.unwrap(node);
    const known = this.symbols.getStaticValue(expression);

    if (typeof known === "string") {
      return () => known;
    }

    if (typescript.isTemplateExpression(expression)) {
      const parts = expression.templateSpans.map((span) => this.readSql(span.expression, builder));
      const texts = expression.templateSpans.map((span) => span.literal.text);

      return parts.every((part) => part !== undefined)
        ? (queryBuilder) => {
            const rest = parts.map((part, index) => part(queryBuilder) + texts[index]);
            return expression.head.text + rest.join("");
          }
        : undefined;
    }

    if (
      typescript.isBinaryExpression(expression) &&
      expression.operatorToken.kind === typescript.SyntaxKind.PlusToken
    ) {
      const left = this.readSql(expression.left, builder);
      const right = this.readSql(expression.right, builder);
      return left && right && ((queryBuilder) => left(queryBuilder) + right(queryBuilder));
    }

    if (typescript.isPropertyAccessExpression(expression)) {
      return expression.name.text === "alias" && this.isBuilder(expression.expression, builder)
        ? (queryBuilder) => this.runtime.getAlias(queryBuilder)
        : undefined;
    }

    if (typescript.isIdentifier(expression)) {
      const declaration = this.findDeclaration(expression);
      const value = declaration && findConstantValue(declaration);
      return value && this.readSql(value, builder);
    }

    const query = this.readChain(expression, builder, "getQuery");
    return query && ((queryBuilder) => String(query(queryBuilder)));
  }

  /** Reads calls on the builder that the function gets, such as `qb.setParameter("age", 18)`. */
  private readChain(
    node: ts.Node,
    builder: ts.Symbol | undefined,
    lastMethod?: string,
  ): ((builder: unknown) => unknown) | undefined {
    const chain = listCalls(node, this.symbols, ({ receiver }) =>
      this.isBuilder(receiver, builder),
    );
    const isWanted = lastMethod === undefined || chain?.at(-1)?.name.text === lastMethod;
    const calls = chain && isWanted ? this.readCalls(chain) : undefined;
    return calls && ((queryBuilder) => this.runtime.run(queryBuilder, calls));
  }

  private isBuilder(node: ts.Expression, builder: ts.Symbol | undefined): boolean {
    return builder !== undefined && this.symbols.getSymbol(node) === builder;
  }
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
