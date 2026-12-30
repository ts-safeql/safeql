import { ast, typescript } from "@ts-safeql/plugin-utils";
import type * as ts from "typescript";
import type { QueryVersions } from "./query-versions";
import type { Scope, Scoped, ScopeResolver } from "./scope";

type Value = ast.StaticValue | undefined;

type Comparison = (left: Value, right: Value) => boolean;

const COMPARISONS: Record<string, Comparison> = {
  "===": (left, right) => left === right,
  "!==": (left, right) => left !== right,
  "==": (left, right) => left == right,
  "!=": (left, right) => left != right,
  ">": (left, right) => (left as number) > (right as number),
  ">=": (left, right) => (left as number) >= (right as number),
  "<": (left, right) => (left as number) < (right as number),
  "<=": (left, right) => (left as number) <= (right as number),
};

type ChoiceReaderParams = {
  checker: ts.TypeChecker;
  symbols: ast.TypeScriptSymbolResolver;
  scopes: ScopeResolver;
  versions: QueryVersions;
};

/** Finds the side of `isNamed ? a : b` that a version of the query has. */
export class ChoiceReader {
  constructor(private readonly params: ChoiceReaderParams) {}

  /** Returns `undefined` when an argument decides the side in a way that isn't known here. */
  pickSide({ condition, whenTrue, whenFalse }: ts.ConditionalExpression, scope: Scope) {
    const isTrue = this.isTrue({ node: condition, scope });

    if (isTrue === undefined) {
      return undefined;
    }

    const side = isTrue ? whenTrue : whenFalse;
    this.params.versions.addSide([side, ...scope.path].map(getPlace).join());
    return side;
  }

  private isTrue(condition: Scoped): boolean | undefined {
    const { node, scope } = this.params.scopes.resolve(condition) ?? condition;

    if (typescript.isConditionalExpression(node)) {
      const side = this.pickSide(node, scope);
      return side && this.isTrue({ node: side, scope });
    }

    if (
      typescript.isPrefixUnaryExpression(node) &&
      node.operator === typescript.SyntaxKind.ExclamationToken
    ) {
      const isTrue = this.isTrue({ node: node.operand, scope });
      return isTrue === undefined ? undefined : !isTrue;
    }

    if (typescript.isBinaryExpression(node)) {
      const left = { node: node.left, scope };
      const right = { node: node.right, scope };
      const operator = node.operatorToken.getText();

      if (operator === "&&" || operator === "||") {
        const isTrue = this.isTrue(left);
        return isTrue === (operator === "&&") ? this.isTrue(right) : isTrue;
      }

      if (operator in COMPARISONS) {
        return this.compare({ node, scope }, [left, right], COMPARISONS[operator]);
      }
    }

    const value = this.readValue(condition);
    return value === ast.UNRESOLVED ? this.pick({ node, scope }) : Boolean(value);
  }

  private compare(
    comparison: Scoped,
    [left, right]: [Scoped, Scoped],
    isMatch: Comparison,
  ): boolean | undefined {
    const first = this.readValue(left);
    const second = this.readValue(right);

    if (first === ast.UNRESOLVED) {
      return this.pick(comparison, second === ast.UNRESOLVED ? comparison : left);
    }

    return second === ast.UNRESOLVED ? this.pick(comparison, right) : isMatch(first, second);
  }

  /** Tries both answers, unless the unknown part of the condition is about an argument that is written. */
  private pick({ node, scope }: Scoped, unknown: Scoped = { node, scope }): boolean | undefined {
    const isDecided = this.listLocalNames(unknown.node, unknown.scope).some((name) => {
      return this.isWritten({ node: name, scope: unknown.scope });
    });

    if (isDecided) {
      return undefined;
    }

    const place = this.listLocalNames(node, scope).length > 0 ? scope.path.map(getPlace) : [];
    const { fileName } = node.getSourceFile();
    return this.params.versions.pick([fileName, node.getText(), ...place].join());
  }

  /** Lists the names in an expression that a helper declares, such as its parameters. */
  private listLocalNames(node: ts.Node, scope: Scope): ts.Identifier[] {
    if (typescript.isPropertyAccessExpression(node)) {
      return this.listLocalNames(node.expression, scope);
    }

    if (!typescript.isIdentifier(node)) {
      const names: ts.Identifier[] = [];
      typescript.forEachChild(node, (child) => {
        names.push(...this.listLocalNames(child, scope));
      });
      return names;
    }

    const declaration = this.params.scopes.findDeclaration(node);
    return scope.path.some((each) => declaration && isInside(declaration, each)) ? [node] : [];
  }

  /** Returns whether the code has the argument itself, such as `"age"` or `{ isTeam: true }`. */
  private isWritten(name: Scoped): boolean {
    const argument = this.params.scopes.resolve(name)?.node;

    return (
      argument === undefined ||
      argument === name.node ||
      typescript.isObjectLiteralExpression(argument) ||
      typescript.isArrayLiteralExpression(argument) ||
      this.readValue(name) !== ast.UNRESOLVED
    );
  }

  /** Returns the value of an expression, such as `18`, `undefined` or a member of an enum, if it is known. */
  private readValue(from: Scoped): Value | typeof ast.UNRESOLVED {
    const resolved = this.params.scopes.resolve(from);

    if (resolved === undefined) {
      return undefined;
    }

    if (typescript.isConditionalExpression(resolved.node)) {
      const side = this.pickSide(resolved.node, resolved.scope);
      return side ? this.readValue({ node: side, scope: resolved.scope }) : ast.UNRESOLVED;
    }

    const type = this.params.checker.getTypeAtLocation(resolved.node);
    const isLiteral = type.isStringLiteral() || type.isNumberLiteral();
    return isLiteral ? type.value : this.params.symbols.getStaticValue(resolved.node);
  }
}

function getPlace(node: ts.Node): string {
  return `${node.getSourceFile().fileName}:${node.getStart()}`;
}

function isInside(node: ts.Node, outer: ts.Node): boolean {
  return (
    node.getSourceFile() === outer.getSourceFile() && node.pos >= outer.pos && node.end <= outer.end
  );
}
