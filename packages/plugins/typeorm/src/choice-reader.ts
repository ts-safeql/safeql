import { ast, typescript } from "@ts-safeql/plugin-utils";
import type * as ts from "typescript";
import type { QueryVersions } from "./query-versions";
import type { Scope, Scoped, ScopeResolver } from "./scope";

type Value = ast.StaticValue | undefined;

const COMPARISONS: Record<string, (left: Value, right: Value) => boolean> = {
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

  pickSide(node: ts.ConditionalExpression, scope: Scope): ts.Expression {
    return this.isTrue({ node: node.condition, scope }) ? node.whenTrue : node.whenFalse;
  }

  private isTrue(condition: Scoped): boolean {
    const { node, scope } = this.params.scopes.resolve(condition) ?? condition;

    if (
      typescript.isPrefixUnaryExpression(node) &&
      node.operator === typescript.SyntaxKind.ExclamationToken
    ) {
      return !this.isTrue({ node: node.operand, scope });
    }

    if (typescript.isBinaryExpression(node)) {
      const left = { node: node.left, scope };
      const right = { node: node.right, scope };
      const operator = node.operatorToken.getText();

      if (operator === "&&") {
        return this.isTrue(left) && this.isTrue(right);
      }

      if (operator === "||") {
        return this.isTrue(left) || this.isTrue(right);
      }

      const first = this.readValue(left);
      const second = this.readValue(right);

      if (operator in COMPARISONS && first !== ast.UNRESOLVED && second !== ast.UNRESOLVED) {
        return COMPARISONS[operator](first, second);
      }
    }

    const value = this.readValue(condition);

    return value === ast.UNRESOLVED
      ? this.params.versions.pick(`${node.getSourceFile().fileName}: ${node.getText()}`)
      : Boolean(value);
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
