import { ast } from "@ts-safeql/plugin-utils";
import type { TSESTree } from "@typescript-eslint/utils";
import type { TsTypeFactsResolver } from "./typefacts-ts";

type Question = "truthy" | "nullish";

interface Test {
  readonly question: Question;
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
  readonly presentValue: TSESTree.Expression | null;
  readonly listOutcomes: (known: Conditions) => readonly ConditionOutcome[];
}

export class ConditionReader {
  constructor(private readonly facts: TsTypeFactsResolver) {}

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

    switch (operator) {
      case "??": {
        const listOutcomes = (known: Conditions) => {
          return listTestOutcomes(this.readTest(left, "nullish"), known);
        };

        return { whenTrue: right, whenFalse: left, presentValue: left, listOutcomes };
      }
      case "||": {
        const listOutcomes = (known: Conditions) => this.listOutcomes(left, known);
        return { whenTrue: left, whenFalse: right, presentValue: left, listOutcomes };
      }
      case "&&": {
        const listOutcomes = (known: Conditions) => this.listOutcomes(left, known);
        return { whenTrue: right, whenFalse: left, presentValue: null, listOutcomes };
      }
    }
  }

  private listOutcomes(node: TSESTree.Expression, known: Conditions): readonly ConditionOutcome[] {
    const value = ast.estree.unwrap(node);

    return value.type === "UnaryExpression" && value.operator === "!"
      ? this.listOutcomes(value.argument, known).map(toOpposite)
      : listTestOutcomes(this.readTest(value, "truthy"), known);
  }

  private readTest(node: TSESTree.Expression, question: Question): Test {
    const value = ast.estree.unwrap(node);
    const tsNode = this.facts.contexts.types.getTsNode(value);
    const text = tsNode.getText().replace(/\s+/g, " ");
    const operand = COMPOSED_TYPES.has(value.type) ? `(${text})` : text;
    const subject = `${tsNode.getSourceFile().fileName}:${text}`;

    return question === "nullish"
      ? { question, subject, text: `${operand} == null`, opposite: `${operand} != null` }
      : { question, subject, text, opposite: `!${operand}` };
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

function findAnswer({ question, subject }: Test, known: Conditions): boolean | null {
  const same = known.find(({ test }) => test.question === question && test.subject === subject);
  return same?.holds ?? null;
}
