import { ast } from "@ts-safeql/plugin-utils";
import type { TSESLint, TSESTree } from "@typescript-eslint/utils";

type Constant = string | number | bigint | boolean | null | undefined;

type Test =
  | { readonly kind: "truthy"; readonly subject: string }
  | { readonly kind: "equals"; readonly subject: string; readonly constant: Constant };

type KnownTest = Test & { readonly holds: boolean };

export type Conditions = readonly KnownTest[];

interface ConditionOutcome {
  readonly conditions: Conditions;
  readonly holds: boolean;
}

export class ConditionReader {
  constructor(private readonly sourceCode: Readonly<TSESLint.SourceCode>) {}

  listOutcomes(node: TSESTree.Expression, known: Conditions): readonly ConditionOutcome[] {
    const condition = ast.estree.unwrap(node);

    switch (condition.type) {
      case "UnaryExpression":
        return condition.operator === "!"
          ? this.listOutcomes(condition.argument, known).map(negate)
          : this.listTestOutcomes(this.readTruthy(condition), known);
      case "LogicalExpression":
        return this.listLogicalOutcomes(condition, known);
      case "BinaryExpression":
        return this.listComparisonOutcomes(condition, known);
      default:
        return this.listTestOutcomes(this.readTruthy(condition), known);
    }
  }

  private listLogicalOutcomes(
    condition: TSESTree.LogicalExpression,
    known: Conditions,
  ): readonly ConditionOutcome[] {
    const { left, operator, right } = condition;

    if (operator === "??") {
      return this.listTestOutcomes(this.readTruthy(condition), known);
    }

    return this.listOutcomes(left, known).flatMap((outcome) => {
      const isKnown = outcome.holds === (operator === "||");
      return isKnown ? [outcome] : this.listOutcomes(right, outcome.conditions);
    });
  }

  private listComparisonOutcomes(
    condition: TSESTree.BinaryExpression,
    known: Conditions,
  ): readonly ConditionOutcome[] {
    const { operator } = condition;
    const tests = this.readComparison(condition);
    const isNegated = operator.startsWith("!");

    if (tests === null) {
      return this.listTestOutcomes(this.readTruthy(condition), known);
    }

    const outcomes = tests.reduce<readonly ConditionOutcome[]>(
      (found, test) => {
        return found.flatMap((outcome) => {
          return outcome.holds ? [outcome] : this.listTestOutcomes(test, outcome.conditions);
        });
      },
      [{ conditions: known, holds: false }],
    );

    return isNegated ? outcomes.map(negate) : outcomes;
  }

  private readComparison({
    left,
    operator,
    right,
  }: TSESTree.BinaryExpression): readonly Test[] | null {
    if (left.type === "PrivateIdentifier") {
      return null;
    }

    const onRight = readConstant(right);
    const written = onRight ?? readConstant(left);

    if (written === null) {
      return null;
    }

    const subject = this.toText(onRight === null ? right : left);
    const { constant } = written;

    switch (operator) {
      case "===":
      case "!==":
        return [{ kind: "equals", subject, constant }];
      case "==":
      case "!=":
        return constant === null || constant === undefined
          ? [null, undefined].map((empty) => ({ kind: "equals", subject, constant: empty }))
          : null;
      default:
        return null;
    }
  }

  private readTruthy(node: TSESTree.Expression): Test {
    return { kind: "truthy", subject: this.toText(node) };
  }

  private toText(node: TSESTree.Expression): string {
    return this.sourceCode.getText(ast.estree.unwrap(node));
  }

  private listTestOutcomes(test: Test, known: Conditions): readonly ConditionOutcome[] {
    const holds = findAnswer(test, known);

    if (holds !== null) {
      return [{ conditions: known, holds }];
    }

    return [false, true].map((answer) => {
      return { conditions: [...known, { ...test, holds: answer }], holds: answer };
    });
  }
}

export function findNeededConditions(
  conditions: Conditions,
  others: readonly Conditions[],
): Conditions {
  return conditions.reduce((kept, condition) => {
    const rest = kept.filter((each) => each !== condition);
    return others.some((other) => canHold(rest, other)) ? kept : rest;
  }, conditions);
}

function canHold(conditions: Conditions, known: Conditions): boolean {
  return conditions.every((condition) => findAnswer(condition, known) !== !condition.holds);
}

export function formatConditions(conditions: Conditions): string {
  return conditions.map((condition) => `\`${formatCondition(condition)}\``).join(" and ");
}

function formatCondition(condition: KnownTest): string {
  const { kind, subject, holds } = condition;

  if (kind === "equals") {
    return `${subject} ${holds ? "===" : "!=="} ${formatConstant(condition.constant)}`;
  }

  if (holds) {
    return subject;
  }

  return /^[\w$.]+(\(.*\))?$/s.test(subject) ? `!${subject}` : `!(${subject})`;
}

function formatConstant(constant: Constant): string {
  switch (typeof constant) {
    case "string":
      return JSON.stringify(constant);
    case "bigint":
      return `${constant}n`;
    default:
      return String(constant);
  }
}

function negate({ conditions, holds }: ConditionOutcome): ConditionOutcome {
  return { conditions, holds: !holds };
}

function findAnswer(test: Test, known: Conditions): boolean | null {
  for (const each of known) {
    const answer = each.subject === test.subject ? findImpliedAnswer(test, each) : null;

    if (answer !== null) {
      return answer;
    }
  }

  return null;
}

function findImpliedAnswer(test: Test, known: KnownTest): boolean | null {
  if (known.kind === "equals" && known.holds) {
    return test.kind === "equals" ? known.constant === test.constant : Boolean(known.constant);
  }

  if (test.kind === "truthy") {
    return known.kind === "truthy" ? known.holds : null;
  }

  const isRuledOut =
    known.kind === "equals"
      ? known.constant === test.constant
      : known.holds !== Boolean(test.constant);

  return isRuledOut ? false : null;
}

function readConstant(node: TSESTree.Node): { readonly constant: Constant } | null {
  if (node.type === "Identifier" && node.name === "undefined") {
    return { constant: undefined };
  }

  if (node.type !== "Literal" || "regex" in node) {
    return null;
  }

  return { constant: node.value };
}
