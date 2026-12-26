import { ast } from "@ts-safeql/plugin-utils";
import type { TSESLint, TSESTree } from "@typescript-eslint/utils";

type Test = Readonly<
  | { kind: "truthy"; subject: string; opposite: string }
  | { kind: "nullish"; subject: string; operand: string }
  | { kind: "equals"; subject: string; operand: string; constant: unknown }
>;

interface Operand {
  readonly subject: string;
  readonly operand: string;
}

interface Condition {
  readonly test: Test;
  readonly holds: boolean;
}

export type Conditions = readonly Condition[];

export interface ConditionOutcome {
  readonly conditions: Conditions;
  readonly holds: boolean;
}

export interface Choice {
  readonly whenTrue: TSESTree.Expression;
  readonly whenFalse: TSESTree.Expression;
  readonly presentValue: TSESTree.Expression | null;
  readonly listOutcomes: (known: Conditions) => readonly ConditionOutcome[];
}

export class ConditionReader {
  constructor(private readonly sourceCode: Readonly<TSESLint.SourceCode>) {}

  readChoice(node: TSESTree.Expression): Choice | null {
    const choice = ast.estree.unwrap(node);

    if (choice.type === "ConditionalExpression") {
      const { test, consequent: whenTrue, alternate: whenFalse } = choice;
      const listOutcomes = (known: Conditions) => this.listOutcomes(test, known);
      return { whenTrue, whenFalse, presentValue: null, listOutcomes };
    }

    if (choice.type !== "LogicalExpression") {
      return null;
    }

    const { left, operator, right } = choice;

    if (operator === "??") {
      const test = { kind: "nullish", ...this.readOperand(left) } as const;
      const listOutcomes = (known: Conditions) => listTestOutcomes(test, known);
      return { whenTrue: right, whenFalse: left, presentValue: left, listOutcomes };
    }

    const [whenTrue, whenFalse] = operator === "&&" ? [right, left] : [left, right];
    const listOutcomes = (known: Conditions) => this.listOutcomes(left, known);
    return { whenTrue, whenFalse, presentValue: left, listOutcomes };
  }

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

    const { subject, operand } = this.readOperand(condition);
    return listTestOutcomes({ kind: "truthy", subject, opposite: `!${operand}` }, known);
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
    const tested = this.readOperand(onRight === null ? right : left);

    if (written !== null && isStrict) {
      return { kind: "equals", ...tested, constant: written.constant };
    }

    if (written !== null && (written.constant ?? null) === null) {
      return { kind: "nullish", ...tested };
    }

    const [equals, differs] = isStrict ? ["===", "!=="] : ["==", "!="];
    const [first, second] = [left, right].map((side) => this.readOperand(side).operand);
    const opposite = `${first} ${differs} ${second}`;
    return { kind: "truthy", subject: `${first} ${equals} ${second}`, opposite };
  }

  private readOperand(node: TSESTree.Node): Operand {
    const operand = ast.estree.unwrap(node);
    const subject = this.sourceCode.getText(operand);
    return { subject, operand: COMPOSED_TYPES.has(operand.type) ? `(${subject})` : subject };
  }
}

const EQUALITY_OPERATORS = new Set(["===", "!==", "==", "!="]);

const COMPOSED_TYPES = new Set(["BinaryExpression", "LogicalExpression", "ConditionalExpression"]);

export function findNeededConditions(
  conditions: Conditions,
  others: readonly Conditions[],
): Conditions {
  return conditions.reduce((kept, condition) => {
    const rest = kept.filter((each) => each !== condition);
    return others.some((other) => canHold(rest, other)) ? kept : rest;
  }, conditions);
}

export function canHold(conditions: Conditions, known: Conditions): boolean {
  return conditions.every(({ test, holds }) => findAnswer(test, known) !== !holds);
}

export function formatConditions(conditions: Conditions): string {
  return conditions.map((condition) => `\`${formatCondition(condition)}\``).join(" and ");
}

function formatCondition({ test, holds }: Condition): string {
  switch (test.kind) {
    case "truthy":
      return holds ? test.subject : test.opposite;
    case "nullish":
      return `${test.operand} ${holds ? "==" : "!="} null`;
    case "equals":
      return `${test.operand} ${holds ? "===" : "!=="} ${formatConstant(test.constant)}`;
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
