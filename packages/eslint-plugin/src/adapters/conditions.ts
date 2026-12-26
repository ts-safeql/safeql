import { ast } from "@ts-safeql/plugin-utils";
import type { TSESLint, TSESTree } from "@typescript-eslint/utils";

type Test = Readonly<
  | { kind: "truthy"; subject: string; opposite: string }
  | { kind: "nullish"; subject: string }
  | { kind: "equals"; subject: string; constant: unknown }
>;

interface Condition {
  readonly test: Test;
  readonly holds: boolean;
}

export type Conditions = readonly Condition[];

export interface ConditionOutcome {
  readonly conditions: Conditions;
  readonly holds: boolean;
}

export class ConditionReader {
  constructor(private readonly sourceCode: Readonly<TSESLint.SourceCode>) {}

  listOutcomes(node: TSESTree.Expression, known: Conditions): readonly ConditionOutcome[] {
    const condition = ast.estree.unwrap(node);

    if (condition.type === "UnaryExpression" && condition.operator === "!") {
      return this.listOutcomes(condition.argument, known).map(toOpposite);
    }

    if (condition.type === "LogicalExpression" && condition.operator !== "??") {
      return this.listLogicalOutcomes(condition, known);
    }

    if (condition.type === "BinaryExpression" && EQUALITY_OPERATORS.has(condition.operator)) {
      const outcomes = listTestOutcomes(this.readEquality(condition), known);
      return condition.operator.startsWith("!") ? outcomes.map(toOpposite) : outcomes;
    }

    const subject = this.getText(condition);
    const opposite = NEGATED_WITHOUT_PARENTHESES.has(condition.type) ? subject : `(${subject})`;
    return listTestOutcomes({ kind: "truthy", subject, opposite: `!${opposite}` }, known);
  }

  private listLogicalOutcomes(
    { left, operator, right }: TSESTree.LogicalExpression,
    known: Conditions,
  ): readonly ConditionOutcome[] {
    return this.listOutcomes(left, known).flatMap((outcome) => {
      const isKnown = outcome.holds === (operator === "||");
      return isKnown ? [outcome] : this.listOutcomes(right, outcome.conditions);
    });
  }

  private readEquality({ left, operator, right }: TSESTree.BinaryExpression): Test {
    const isStrict = operator === "===" || operator === "!==";
    const onRight = readConstant(right);
    const written = onRight ?? readConstant(left);
    const subject = this.getText(onRight === null ? right : left);

    if (written !== null && isStrict) {
      return { kind: "equals", subject, constant: written.constant };
    }

    if (written !== null && (written.constant ?? null) === null) {
      return { kind: "nullish", subject };
    }

    const [equals, differs] = isStrict ? ["===", "!=="] : ["==", "!="];
    const [first, second] = [this.getText(left), this.getText(right)];
    const opposite = `${first} ${differs} ${second}`;
    return { kind: "truthy", subject: `${first} ${equals} ${second}`, opposite };
  }

  private getText(node: TSESTree.Node): string {
    return this.sourceCode.getText(ast.estree.unwrap(node));
  }
}

const EQUALITY_OPERATORS = new Set(["===", "!==", "==", "!="]);

const NEGATED_WITHOUT_PARENTHESES = new Set(["Identifier", "MemberExpression", "CallExpression"]);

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
  return conditions.every(({ test, holds }) => findAnswer(test, known) !== !holds);
}

export function formatConditions(conditions: Conditions): string {
  return conditions.map((condition) => `\`${formatCondition(condition)}\``).join(" and ");
}

function formatCondition({ test, holds }: Condition): string {
  const { subject } = test;

  switch (test.kind) {
    case "truthy":
      return holds ? subject : test.opposite;
    case "nullish":
      return `${subject} ${holds ? "==" : "!="} null`;
    case "equals":
      return `${subject} ${holds ? "===" : "!=="} ${formatConstant(test.constant)}`;
  }
}

function formatConstant(constant: unknown): string {
  switch (typeof constant) {
    case "string":
      return JSON.stringify(constant);
    case "bigint":
      return `${constant}n`;
    default:
      return String(constant);
  }
}

function toOpposite({ conditions, holds }: ConditionOutcome): ConditionOutcome {
  return { conditions, holds: !holds };
}

function listTestOutcomes(test: Test, known: Conditions): readonly ConditionOutcome[] {
  const answer = findAnswer(test, known);
  const answers = answer === null ? [false, true] : [answer];

  return answers.map((holds) => {
    return { conditions: answer === null ? [...known, { test, holds }] : known, holds };
  });
}

function findAnswer(test: Test, known: Conditions): boolean | null {
  const related = known.filter((each) => each.test.subject === test.subject);

  const values = [test, ...related.map((each) => each.test)]
    .flatMap((each) => (each.kind === "equals" ? [each.constant] : []))
    .concat(EXAMPLE_VALUES)
    .filter((value) => related.every((each) => isTrueFor(each.test, value) === each.holds));

  const [answer, ...others] = new Set(values.map((value) => isTrueFor(test, value)));
  return others.length === 0 ? answer : null;
}

const EXAMPLE_VALUES: readonly unknown[] = [undefined, null, Number.NaN, {}];

function isTrueFor(test: Test, value: unknown): boolean {
  switch (test.kind) {
    case "truthy":
      return Boolean(value);
    case "nullish":
      return value === null || value === undefined;
    case "equals":
      return value === test.constant;
  }
}

function readConstant(node: TSESTree.Node): { readonly constant: unknown } | null {
  if (node.type === "Identifier" && node.name === "undefined") {
    return { constant: undefined };
  }

  if (node.type === "UnaryExpression" && node.operator === "-") {
    const number = readConstant(node.argument);
    return typeof number?.constant === "number" ? { constant: -number.constant } : null;
  }

  return node.type === "Literal" && !("regex" in node) ? { constant: node.value } : null;
}
