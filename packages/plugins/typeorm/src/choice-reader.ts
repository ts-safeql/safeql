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
  private pick(condition: Scoped, unknown = condition): boolean | undefined {
    if (this.hasWrittenArgument(unknown.node, unknown.scope)) {
      return undefined;
    }

    const { node, scope } = condition;
    return this.params.versions.pick([node.getText(), ...scope.path.map(getPlace)].join());
  }

  /** Returns whether an expression such as `name.length` is about an argument such as `"age"` or `{ isTeam }`. */
  private hasWrittenArgument(node: ts.Node, scope: Scope): boolean {
    if (typescript.isPropertyAccessExpression(node)) {
      return this.hasWrittenArgument(node.expression, scope);
    }

    if (!typescript.isIdentifier(node)) {
      return Boolean(
        typescript.forEachChild(node, (child) => this.hasWrittenArgument(child, scope)),
      );
    }

    const declaration = this.params.scopes.findDeclaration(node);
    const isLocal = scope.path.some((each) => declaration && isInside(declaration, each));
    const argument = this.params.scopes.resolve({ node, scope });

    return (
      isLocal &&
      (argument === undefined ||
        argument.node === node ||
        isWritten(argument.node) ||
        this.readValue(argument) !== ast.UNRESOLVED)
    );
  }

  /** Returns the value of an expression, such as `18`, `undefined` or a member of an enum, if it is known. */
  private readValue(from: Scoped): Value | typeof ast.UNRESOLVED {
    const resolved = this.params.scopes.resolve(from);

    if (resolved === undefined) {
      return undefined;
    }

    const type = this.params.checker.getTypeAtLocation(resolved.node);
    const isLiteral = type.isStringLiteral() || type.isNumberLiteral();
    return isLiteral ? type.value : this.params.symbols.getStaticValue(resolved.node);
  }
}

function getPlace(node: ts.Node): string {
  return `${node.getSourceFile().fileName}:${node.getStart()}`;
}

function isWritten(node: ts.Node): boolean {
  return typescript.isObjectLiteralExpression(node) || typescript.isArrayLiteralExpression(node);
}

function isInside(node: ts.Node, outer: ts.Node): boolean {
  return (
    node.getSourceFile() === outer.getSourceFile() && node.pos >= outer.pos && node.end <= outer.end
  );
}
