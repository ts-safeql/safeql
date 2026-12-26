import { ast } from "@ts-safeql/plugin-utils";
import type { TSESTree } from "@typescript-eslint/utils";
import type { TsTypeFactsResolver } from "./typefacts-ts";

interface Test {
  readonly subject: string;
  readonly text: string;
  readonly opposite: string;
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
  readonly listOutcomes: (known: Conditions) => readonly ConditionOutcome[];
}

export class ConditionReader {
  constructor(private readonly facts: TsTypeFactsResolver) {}

  readChoice(node: TSESTree.Expression): Choice | null {
    const choice = ast.estree.unwrap(node);

    if (choice.type !== "ConditionalExpression") {
      return null;
    }

    const { test, consequent: whenTrue, alternate: whenFalse } = choice;
    return { whenTrue, whenFalse, listOutcomes: (known) => this.listOutcomes(test, known) };
  }

  private listOutcomes(node: TSESTree.Expression, known: Conditions): readonly ConditionOutcome[] {
    const value = ast.estree.unwrap(node);

    return value.type === "UnaryExpression" && value.operator === "!"
      ? this.listOutcomes(value.argument, known).map(toOpposite)
      : listTestOutcomes(this.readTest(value), known);
  }

  private readTest(node: TSESTree.Expression): Test {
    const tsNode = this.facts.contexts.types.getTsNode(node);
    const text = tsNode.getText().replace(/\s+/g, " ");
    const operand = COMPOSED_TYPES.has(node.type) ? `(${text})` : text;
    const subject = `${tsNode.getSourceFile().fileName}:${text}`;
    return { subject, text, opposite: `!${operand}` };
  }
}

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

export function formatConditions(conditions: Conditions): string {
  return conditions
    .map(({ test, holds }) => `\`${holds ? test.text : test.opposite}\``)
    .join(" and ");
}

function canHold(conditions: Conditions, known: Conditions): boolean {
  return conditions.every(({ test, holds }) => findAnswer(test, known) !== !holds);
}

function toOpposite({ conditions, holds }: ConditionOutcome): ConditionOutcome {
  return { conditions, holds: !holds };
}

function listTestOutcomes(test: Test, known: Conditions): readonly ConditionOutcome[] {
  const answer = findAnswer(test, known);

  return answer === null
    ? [false, true].map((holds) => ({ conditions: [...known, { test, holds }], holds }))
    : [{ conditions: known, holds: answer }];
}

function findAnswer({ subject }: Test, known: Conditions): boolean | null {
  return known.find(({ test }) => test.subject === subject)?.holds ?? null;
}
