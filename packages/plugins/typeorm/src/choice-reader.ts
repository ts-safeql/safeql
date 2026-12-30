import { ast, typescript } from "@ts-safeql/plugin-utils";
import type * as ts from "typescript";
import type { QueryVersions, Value } from "./query-versions";
import type { Scope, Scoped, ScopeResolver } from "./scope";

type Comparison = (left: Value, right: Value) => boolean;

/** `!==` and `!=` are the opposites of these. */
const EQUALITIES: Record<string, Comparison> = {
  "===": (left, right) => left === right,
  "==": (left, right) => (left ?? null) === (right ?? null),
};

const COMPARISONS: Record<string, Comparison> = {
  ...EQUALITIES,
  ">": (left, right) => (left as number) > (right as number),
  ">=": (left, right) => (left as number) >= (right as number),
  "<": (left, right) => (left as number) < (right as number),
  "<=": (left, right) => (left as number) <= (right as number),
};

/** The values of the types that TypeScript gives no value for. */
const VALUES_BY_TYPE = new Map<string, Value>([
  ["true", true],
  ["false", false],
  ["null", null],
  ["undefined", undefined],
]);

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

      if (operator in COMPARISONS) {
        return this.compare(left, right, operator);
      }

      if (operator === "!==" || operator === "!=") {
        return !this.compare(left, right, operator.replace("!", "="));
      }
    }

    return this.params.versions.answer({
      subject: this.describe(condition),
      test: "is truthy",
      values: this.listValues(condition),
      isMatch: Boolean,
    });
  }

  private compare(left: Scoped, right: Scoped, operator: string): boolean {
    const values = this.listValues(left);
    const others = this.listValues(right);

    if (operator in EQUALITIES && values?.length === 1 && others?.length !== 1) {
      return this.compare(right, left, operator);
    }

    const subject = this.describe(left);
    const test = `${operator} ${this.describe(right)}`;

    if (others?.length !== 1) {
      return this.params.versions.answer({ subject: `${subject} ${test}`, test, isMatch: Boolean });
    }

    const [other] = others;
    const isMatch = (value: Value): boolean => COMPARISONS[operator](value, other);
    const isTrue = this.params.versions.answer({ subject, test, values, isMatch });

    if (isTrue && operator in EQUALITIES && values === undefined) {
      this.params.versions.setValue(subject, other);
    }

    return isTrue;
  }

  /** Returns the values that the expression can have, when the code or its type names all of them. */
  private listValues(from: Scoped): Value[] | undefined {
    const resolved = this.params.scopes.resolve(from);

    if (resolved === undefined) {
      return [undefined];
    }

    const known = this.params.symbols.getStaticValue(resolved.node);

    if (known !== ast.UNRESOLVED) {
      return [known];
    }

    const type = this.params.checker.getTypeAtLocation(resolved.node);
    const values = (type.isUnion() ? type.types : [type]).map((each) => this.readValue(each));
    return values.every((value) => value !== ast.UNRESOLVED) ? values : undefined;
  }

  private readValue(type: ts.Type): Value | typeof ast.UNRESOLVED {
    if (type.isStringLiteral() || type.isNumberLiteral()) {
      return type.value;
    }

    const name = this.params.checker.typeToString(type);
    return VALUES_BY_TYPE.has(name) ? VALUES_BY_TYPE.get(name) : ast.UNRESOLVED;
  }

  /** Returns the text of an expression and of the arguments in it, which differ between calls of a helper. */
  private describe(from: Scoped): string {
    const { node, scope } = this.params.scopes.resolve(from) ?? from;
    const parts = [node.getSourceFile().fileName, node.getText()];

    const visit = (child: ts.Node): void => {
      const argument = this.params.scopes.findArgument(child, scope);

      if (argument) {
        parts.push(this.describe(argument));
      } else {
        typescript.forEachChild(child, visit);
      }
    };

    visit(node);
    return parts.join(" ");
  }
}
