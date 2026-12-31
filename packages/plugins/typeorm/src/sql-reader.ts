import { ast, typescript } from "@ts-safeql/plugin-utils";
import type * as ts from "typescript";
import { listCalls, type MethodCall } from "./builder-chain";
import type { ChoiceReader } from "./choice-reader";
import type { BuilderCall, QueryBuilderRuntime } from "./query-builder-runtime";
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
  choices: ChoiceReader;
  readCalls: (chain: MethodCall[], scope: Scope) => BuilderCall[] | undefined;
};

/** The members of a builder that leave its query as it is. */
const READS = ["alias", "subQuery"];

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

  /** Reads the function in `new Brackets((qb) => { … })`. The one it returns fails when a condition isn't known. */
  readBrackets(from: Scoped): ((builder: unknown) => void) | undefined {
    const added = this.findFunction(from);
    const steps = added && listBracketSteps(added.declaration);
    const [first] = added?.declaration.parameters ?? [];
    const parameter = first && this.symbols.getSymbol(first.name);

    if (added === undefined || steps === undefined || parameter === undefined) {
      return undefined;
    }

    return (value) => {
      const scope = { ...added.scope, builder: { parameter, value } };

      if (!steps.every((node) => this.runStep({ node, scope }))) {
        throw new Error("The conditions in the brackets are only known when the code runs.");
      }
    };
  }

  private readBody({ steps, result }: FunctionBody, scope: Scope): string | undefined {
    const isKnown = steps.every((node) => this.runStep({ node, scope }));
    return isKnown ? this.readText({ node: result, scope }) : undefined;
  }

  /** Returns whether it is known what the step does to the builder. A constant such as `"m.age"` does nothing. */
  private runStep(step: Scoped): boolean {
    const isUnrelated = isConstant(step.node) && !this.usesBuilder(step.node, step.scope);
    return isUnrelated || this.runChain(step) !== undefined;
  }

  /** Returns whether the code does more with the builder than read its alias or start a subquery. */
  private usesBuilder(node: ts.Node, scope: Scope): boolean {
    if (typescript.isIdentifier(node) && this.isBuilder(node, scope)) {
      const { parent } = node;
      return !typescript.isPropertyAccessExpression(parent) || !READS.includes(parent.name.text);
    }

    return Boolean(typescript.forEachChild(node, (child) => this.usesBuilder(child, scope)));
  }

  private findFunction(from: Scoped): ScopedFunction | undefined {
    const value = this.findValue(from);

    return value && isFunction(value.node)
      ? { declaration: value.node, scope: value.scope }
      : undefined;
  }

  /** Follows a name to its value, a choice to one side, and a call such as `isAdult(18)` to what it returns. */
  findValue(from: Scoped): Scoped | undefined {
    const resolved = this.scopes.resolve(from);

    if (resolved === undefined) {
      return undefined;
    }

    const { node, scope } = resolved;

    if (typescript.isConditionalExpression(node)) {
      const side = this.params.choices.pickSide(node, scope);
      return side && this.findValue({ node: side, scope });
    }

    if (typescript.isCallExpression(node)) {
      const result = this.readCall(node, scope);
      return result && this.findValue(result);
    }

    if (!typescript.isIdentifier(node) && !typescript.isPropertyAccessExpression(node)) {
      return resolved;
    }

    const declaration = this.scopes.findDeclaration(node);

    if (
      declaration &&
      (typescript.isFunctionDeclaration(declaration) || typescript.isMethodDeclaration(declaration))
    ) {
      return { node: declaration, scope };
    }

    const value =
      declaration && typescript.isPropertyAccessExpression(node)
        ? findConstantValue(declaration)
        : undefined;

    return value && this.findValue({ node: value, scope });
  }

  /** Returns what a call returns, with the arguments as the values of the parameters. */
  private readCall(call: ts.CallExpression, scope: Scope): Scoped | undefined {
    const called = this.findFunction({ node: call.expression, scope });
    const body = called && findBody(called.declaration);

    if (
      called === undefined ||
      body === undefined ||
      !body.steps.every(isConstant) ||
      scope.path.includes(called.declaration)
    ) {
      return undefined;
    }

    return { node: body.result, scope: this.scopes.enter(called, { node: call, scope }) };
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
      const side = this.params.choices.pickSide(node, scope);
      return side && this.readValue({ node: side, scope });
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

  const statements = listReachable(body);
  const last = statements.at(-1);
  const steps = listSteps(statements.slice(0, -1));

  return steps && last && typescript.isReturnStatement(last) && last.expression
    ? { steps, result: last.expression }
    : undefined;
}

/** Returns what the function of `Brackets` runs, whose result isn't used. */
function listBracketSteps({ body }: ts.FunctionLikeDeclaration): ts.Expression[] | undefined {
  return body && typescript.isBlock(body) ? listSteps(listReachable(body)) : body && [body];
}

/** Returns the statements up to the first `return`, because the ones after it never run. */
function listReachable({ statements }: ts.Block): readonly ts.Statement[] {
  const end = statements.findIndex(typescript.isReturnStatement);
  return end === -1 ? statements : statements.slice(0, end + 1);
}

/** Returns what the statements run in order, or `undefined` when one is a branch or a loop. */
function listSteps(statements: readonly ts.Statement[]): ts.Expression[] | undefined {
  const steps = statements.map(listExpressions);
  return steps.every((each) => each !== undefined) ? steps.flat() : undefined;
}

function listExpressions(statement: ts.Statement): ts.Expression[] | undefined {
  if (typescript.isVariableStatement(statement) && isConst(statement.declarationList)) {
    return statement.declarationList.declarations.flatMap(({ initializer }) => initializer ?? []);
  }

  const isStep =
    typescript.isExpressionStatement(statement) || typescript.isReturnStatement(statement);

  return isStep && statement.expression ? [statement.expression] : undefined;
}

function isFunction(node: ts.Node): node is ts.FunctionLikeDeclaration {
  return (
    typescript.isArrowFunction(node) ||
    typescript.isFunctionExpression(node) ||
    typescript.isFunctionDeclaration(node) ||
    typescript.isMethodDeclaration(node)
  );
}

function isConstant({ parent }: ts.Node): boolean {
  return typescript.isVariableDeclaration(parent);
}
