import { ast, typescript } from "@ts-safeql/plugin-utils";
import type * as ts from "typescript";
import type { Scoped, ScopeResolver } from "./scope";

type Answer = { condition: string; isTrue: boolean };

const MAX_VERSIONS = 64;

/** Reads a query once for each way its choices can turn out, such as both sides of `isNamed ? a : b`. */
export class QueryVersions {
  private answers: Answer[] = [];

  constructor(private readonly scopes: ScopeResolver) {}

  /** Returns every SQL that the query can have, or `undefined` when one isn't known or there are too many. */
  list(read: () => string | undefined): string[] | undefined {
    const texts = new Set<string>();
    this.answers = [];

    for (let count = 0; count < MAX_VERSIONS; count++) {
      const text = read();

      if (text === undefined) {
        return undefined;
      }

      texts.add(text);

      if (!this.goToNext()) {
        return [...texts];
      }
    }

    return undefined;
  }

  /** Returns whether the condition is true in this version. It is both in turn when the code doesn't tell. */
  isTrue(condition: Scoped): boolean {
    const resolved = this.scopes.resolve(condition);

    if (resolved === undefined) {
      return false;
    }

    const { node, scope } = resolved;

    if (
      typescript.isPrefixUnaryExpression(node) &&
      node.operator === typescript.SyntaxKind.ExclamationToken
    ) {
      return !this.isTrue({ node: node.operand, scope });
    }

    if (typescript.isBinaryExpression(node)) {
      const left = { node: node.left, scope };
      const right = { node: node.right, scope };

      switch (node.operatorToken.kind) {
        case typescript.SyntaxKind.AmpersandAmpersandToken:
          return this.isTrue(left) && this.isTrue(right);
        case typescript.SyntaxKind.BarBarToken:
          return this.isTrue(left) || this.isTrue(right);
        case typescript.SyntaxKind.EqualsEqualsEqualsToken:
          return this.isEqual(left, right);
        case typescript.SyntaxKind.ExclamationEqualsEqualsToken:
          return !this.isEqual(left, right);
      }
    }

    const value = this.scopes.getValue(resolved);
    return value === ast.UNRESOLVED ? this.pick(this.describe(resolved)) : Boolean(value);
  }

  private isEqual(left: Scoped, right: Scoped): boolean {
    const values = [left, right].map((each) => this.scopes.getValue(each));

    return values.includes(ast.UNRESOLVED)
      ? this.pick(`${this.describe(left)} === ${this.describe(right)}`)
      : values[0] === values[1];
  }

  /** Returns the text of a condition and of the arguments in it, which differ between calls of a helper. */
  private describe(from: Scoped): string {
    const { node, scope } = this.scopes.resolve(from) ?? from;
    const parts = [node.getSourceFile().fileName, node.getText()];

    const visit = (child: ts.Node): void => {
      const argument = this.scopes.findArgument(child, scope);

      if (argument) {
        parts.push(this.describe(argument));
      } else {
        typescript.forEachChild(child, visit);
      }
    };

    visit(node);
    return parts.join(" ");
  }

  /** Returns one answer for the same condition, wherever it is in the version. */
  private pick(condition: string): boolean {
    const known = this.answers.find((answer) => answer.condition === condition);

    if (known) {
      return known.isTrue;
    }

    this.answers.push({ condition, isTrue: true });
    return true;
  }

  private goToNext(): boolean {
    const last = this.answers.findLastIndex(({ isTrue }) => isTrue);

    if (last === -1) {
      return false;
    }

    this.answers = [...this.answers.slice(0, last), { ...this.answers[last], isTrue: false }];
    return true;
  }
}
