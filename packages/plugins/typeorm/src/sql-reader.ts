import { ast, typescript } from "@ts-safeql/plugin-utils";
import type * as ts from "typescript";
import { listCalls, type MethodCall } from "./builder-chain";
import type { BuilderCall, QueryBuilderRuntime } from "./query-builder-runtime";
import type { QueryVersions } from "./query-versions";
import {
  findConstantValue,
  isConst,
  type Scope,
  type Scoped,
  type ScopedFunction,
  type ScopeResolver,
} from "./scope";

type SqlReaderParams = {
  symbols: ast.TypeScriptSymbolResolver;
  scopes: ScopeResolver;
  runtime: QueryBuilderRuntime;
  versions: QueryVersions;
  readCalls: (chain: MethodCall[], scope: Scope) => BuilderCall[] | undefined;
};

type FunctionBody = { steps: ts.Expression[]; result: ts.Expression };

/** Reads the SQL that an expression has, or that a function returns. */
export class SqlReader {
  private readonly symbols: ast.TypeScriptSymbolResolver;
  private readonly scopes: ScopeResolver;

  constructor(private readonly params: SqlReaderParams) {
    this.symbols = params.symbols;
    this.scopes = params.scopes;
  }

  /** Returns the SQL of a string, a template, or a call such as `isActive("m")`, if it is known. */
  readText(from: Scoped): string | undefined {
    return this.readValue(from)?.toString();
  }

  /**
   * Reads a condition such as `(qb) => { qb.setParameters({ age }); return "m.age > :age"; }`.
   * Returns a function that does the same for TypeORM. One that gets a builder fails when its SQL isn't known.
   */
  readFunction(from: Scoped): ((builder: unknown) => string) | undefined {
    const condition = this.findFunction(from);
    const body = condition && findBody(condition.declaration);

    if (condition === undefined || body === undefined) {
      return undefined;
    }

    const [first] = condition.declaration.parameters;
    const parameter = first && this.symbols.getSymbol(first.name);

    if (parameter === undefined) {
      const sql = this.readBody(body, condition.scope);
      return sql === undefined ? undefined : () => sql;
    }

    return (value) => {
      const sql = this.readBody(body, { ...condition.scope, builder: { parameter, value } });

      if (sql === undefined) {
        throw new Error("The SQL of the function is only known when the code runs.");
      }

      return sql;
    };
  }

  private readBody({ steps, result }: FunctionBody, scope: Scope): string | undefined {
    const isKnown = steps.every((node) => this.runChain({ node, scope }) !== undefined);
    return isKnown ? this.readText({ node: result, scope }) : undefined;
  }

  /** Follows a name to its function, and a call such as `isAdult(18)` to the function it returns. */
  private findFunction(from: Scoped): ScopedFunction | undefined {
    const resolved = this.scopes.resolve(from);

    if (resolved === undefined) {
      return undefined;
    }

    const { node, scope } = resolved;

    if (typescript.isArrowFunction(node) || typescript.isFunctionExpression(node)) {
      return { declaration: node, scope };
    }

    if (typescript.isConditionalExpression(node)) {
      return this.findFunction(this.pickSide(node, scope));
    }

    if (typescript.isCallExpression(node)) {
      const result = this.readCall(node, scope);
      return result && this.findFunction(result);
    }

    const declaration = this.scopes.findDeclaration(node);

    if (
      declaration &&
      (typescript.isFunctionDeclaration(declaration) || typescript.isMethodDeclaration(declaration))
    ) {
      return { declaration, scope };
    }

    const value =
      declaration && typescript.isPropertyAccessExpression(node)
        ? findConstantValue(declaration)
        : undefined;

    return value && this.findFunction({ node: value, scope });
  }

  /** Returns what a call returns, with the arguments as the values of the parameters. */
  private readCall(call: ts.CallExpression, scope: Scope): Scoped | undefined {
    const called = this.findFunction({ node: call.expression, scope });
    const body = called && findBody(called.declaration);

    if (
      called === undefined ||
      body === undefined ||
      body.steps.length > 0 ||
      scope.path.includes(called.declaration)
    ) {
      return undefined;
    }

    return { node: body.result, scope: this.scopes.enter(called, { node: call, scope }) };
  }

  private pickSide(node: ts.ConditionalExpression, scope: Scope): Scoped {
    const isTrue = this.params.versions.isTrue({ node: node.condition, scope });
    return { node: isTrue ? node.whenTrue : node.whenFalse, scope };
  }

  private readValue(from: Scoped): string | number | undefined {
    const resolved = this.scopes.resolve(from);

    if (resolved === undefined) {
      return undefined;
    }

    const { node, scope } = resolved;
    const known = this.symbols.getStaticValue(node);

    if (typeof known === "string" || typeof known === "number") {
      return known;
    }

    if (typescript.isConditionalExpression(node)) {
      return this.readValue(this.pickSide(node, scope));
    }

    if (typescript.isTemplateExpression(node)) {
      const parts = node.templateSpans.map((span) => {
        return this.readValue({ node: span.expression, scope });
      });
      const rest = node.templateSpans.map(({ literal }, index) => `${parts[index]}${literal.text}`);
      return parts.includes(undefined) ? undefined : node.head.text + rest.join("");
    }

    if (
      typescript.isBinaryExpression(node) &&
      node.operatorToken.kind === typescript.SyntaxKind.PlusToken
    ) {
      const left = this.readValue({ node: node.left, scope });
      const right = this.readValue({ node: node.right, scope });
      return left === undefined || right === undefined ? undefined : add(left, right);
    }

    if (typescript.isPropertyAccessExpression(node)) {
      return node.name.text === "alias" && this.isBuilder(node.expression, scope)
        ? this.params.runtime.getAlias(scope.builder?.value)
        : undefined;
    }

    const query = this.runChain(resolved, "getQuery");

    if (query !== undefined) {
      return String(query);
    }

    const result = typescript.isCallExpression(node) ? this.readCall(node, scope) : undefined;
    return result && this.readValue(result);
  }

  /** Makes the calls on the builder that the function gets, such as `qb.setParameter("age", 18)`. */
  private runChain({ node, scope }: Scoped, lastMethod?: string): unknown {
    const chain = listCalls(node, this.symbols, ({ receiver }) => this.isBuilder(receiver, scope));
    const isWanted = lastMethod === undefined || chain?.at(-1)?.name.text === lastMethod;
    const calls = chain && isWanted ? this.params.readCalls(chain, scope) : undefined;
    return calls && this.params.runtime.run(scope.builder?.value, calls);
  }

  private isBuilder(node: ts.Expression, { builder }: Scope): boolean {
    return builder !== undefined && this.symbols.getSymbol(node) === builder.parameter;
  }
}

function add(left: string | number, right: string | number): string | number {
  return typeof left === "number" && typeof right === "number" ? left + right : `${left}${right}`;
}

/** Returns what a function runs and then returns, or `undefined` when it has a branch or a loop. */
function findBody({ body }: ts.FunctionLikeDeclaration): FunctionBody | undefined {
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
