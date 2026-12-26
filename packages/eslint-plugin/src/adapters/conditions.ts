import { ast } from "@ts-safeql/plugin-utils";
import type { TSESTree } from "@typescript-eslint/utils";
import type { TsTypeFactsResolver } from "./typefacts-ts";

type Question = Readonly<
  { kind: "truthy" } | { kind: "nullish" } | { kind: "equals"; constant: unknown }
>;

interface Test {
  readonly question: Question;
  readonly subject: string;
  readonly text: string;
  readonly operand: string;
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

interface AskedNode {
  readonly node: TSESTree.Node;
  readonly question: Question;
  readonly known: Conditions;
}

export class ConditionReader {
  private readonly openConstants = new Set<TSESTree.Expression>();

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
          return this.listAnswers({ node: left, question: NULLISH, known });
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

  listOutcomes(node: TSESTree.Expression, known: Conditions): readonly ConditionOutcome[] {
    return this.listAnswers({ node, question: TRUTHY, known });
  }

  private listEqualityOutcomes(
    { left, operator, right }: TSESTree.BinaryExpression,
    known: Conditions,
  ): readonly ConditionOutcome[] {
    const isStrict = operator === "===" || operator === "!==";
    const onRight = readConstant(right);
    const written = onRight ?? readConstant(left);
    const tested = onRight === null ? right : left;

    if (written !== null && isStrict) {
      const question = { kind: "equals", constant: written.constant } as const;
      return this.listAnswers({ node: tested, question, known });
    }

    if (written !== null && (written.constant ?? null) === null) {
      return this.listAnswers({ node: tested, question: NULLISH, known });
    }

    const [equals, differs] = isStrict ? ["===", "!=="] : ["==", "!="];
    const [first, second] = [left, right].map((side) => this.readTest(side, TRUTHY));
    const text = `${first.operand} ${equals} ${second.operand}`;
    const opposite = `${first.operand} ${differs} ${second.operand}`;
    const subject = `${first.subject} ${equals} ${second.subject}`;
    return listTestOutcomes({ question: TRUTHY, subject, text, operand: text, opposite }, known);
  }

  private listAnswers({ node, question, known }: AskedNode): readonly ConditionOutcome[] {
    const value = unwrapNode(node);
    const constant = readConstant(value);

    if (constant !== null) {
      return [{ conditions: known, holds: isTrueFor(question, constant.constant) }];
    }

    if (this.isAlwaysObject(value)) {
      return [{ conditions: known, holds: question.kind === "truthy" }];
    }

    const outcomes =
      value.type === "Identifier"
        ? this.listConstantAnswers(value, { question, known })
        : this.listComposedAnswers({ node: value, question, known });

    return outcomes === null || outcomes.length > MAX_OUTCOMES
      ? listTestOutcomes(this.readTest(value, question), known)
      : outcomes;
  }

  private listComposedAnswers({
    node,
    question,
    known,
  }: AskedNode): readonly ConditionOutcome[] | null {
    if (question.kind === "truthy" && node.type === "UnaryExpression" && node.operator === "!") {
      return this.listOutcomes(node.argument, known).map(toOpposite);
    }

    if (
      question.kind === "truthy" &&
      node.type === "BinaryExpression" &&
      EQUALITY_OPERATORS.has(node.operator)
    ) {
      const outcomes = this.listEqualityOutcomes(node, known);
      return node.operator.startsWith("!") ? outcomes.map(toOpposite) : outcomes;
    }

    if (question.kind === "truthy" && isBooleanCall(node)) {
      const [argument] = node.arguments;
      return this.listAnswers({ node: argument, question, known });
    }

    const choice = isExpression(node) ? this.readChoice(node) : null;

    if (choice === null) {
      return null;
    }

    const { whenTrue, whenFalse, listOutcomes } = choice;
    const isCondition = question.kind === "truthy" && isLogicalTest(node);

    if (!isCondition && ![whenTrue, whenFalse].some(isKnownAnswer)) {
      return null;
    }

    return listOutcomes(known).flatMap(({ conditions, holds }) => {
      return this.listAnswers({ node: holds ? whenTrue : whenFalse, question, known: conditions });
    });
  }

  private listConstantAnswers(
    identifier: TSESTree.Identifier,
    { question, known }: Omit<AskedNode, "node">,
  ): readonly ConditionOutcome[] | null {
    const { types } = this.facts.contexts;

    const initializer = types.isReassignable(identifier)
      ? null
      : types.resolveInitializer(identifier);

    if (initializer === null || this.openConstants.has(initializer)) {
      return null;
    }

    const node = ast.estree.unwrap(initializer);

    if (readConstant(node) !== null) {
      return null;
    }

    if (this.isAlwaysObject(node)) {
      return this.listAnswers({ node, question, known });
    }

    this.openConstants.add(initializer);

    const outcomes =
      node.type === "Identifier"
        ? this.listConstantAnswers(node, { question, known })
        : this.listComposedAnswers({ node, question, known });

    const { subject } = this.readTest(node, question);

    this.openConstants.delete(initializer);

    return outcomes ?? listTestOutcomes({ ...this.readTest(identifier, question), subject }, known);
  }

  private isAlwaysObject(node: TSESTree.Node): boolean {
    return isCall(node) && this.facts.isAlwaysObject(node);
  }

  private readTest(node: TSESTree.Node, question: Question): Test {
    const value = unwrapNode(node);
    const tsNode = this.facts.contexts.types.getTsNode(value);
    const text = tsNode.getText().replace(/\s+/g, " ");
    const operand = COMPOSED_TYPES.has(value.type) ? `(${text})` : text;
    const isKeptResult = this.openConstants.size > 0 && ast.estree.hasDescendant(value, isCall);
    const place = isKeptResult ? `${value.range[0]}:` : "";
    const subject = `${tsNode.getSourceFile().fileName}:${place}${text}`;
    return { question, subject, text, operand, opposite: `!${operand}` };
  }
}

const TRUTHY = { kind: "truthy" } as const;
const NULLISH = { kind: "nullish" } as const;
const MAX_OUTCOMES = 64;

const EQUALITY_OPERATORS = new Set(["===", "!==", "==", "!="]);
const COMPOSED_TYPES = new Set(["BinaryExpression", "LogicalExpression", "ConditionalExpression"]);

function isCall({ type }: TSESTree.Node): boolean {
  return type === "CallExpression" || type === "TaggedTemplateExpression";
}

function isBooleanCall(node: TSESTree.Node): node is TSESTree.CallExpression {
  return (
    node.type === "CallExpression" &&
    node.callee.type === "Identifier" &&
    node.callee.name === "Boolean" &&
    node.arguments.length === 1
  );
}

function isLogicalTest(node: TSESTree.Node): boolean {
  return node.type === "LogicalExpression" && node.operator !== "??";
}

function isKnownAnswer(node: TSESTree.Expression): boolean {
  const value = ast.estree.unwrap(node);

  if (value.type === "ConditionalExpression") {
    return isKnownAnswer(value.consequent) || isKnownAnswer(value.alternate);
  }

  const constant = readConstant(value);

  return constant === null
    ? value.type === "TaggedTemplateExpression"
    : [null, undefined, false].some((absent) => absent === constant.constant);
}

function isExpression(node: TSESTree.Node): node is TSESTree.Expression {
  return node.type !== "PrivateIdentifier";
}

function unwrapNode(node: TSESTree.Node): TSESTree.Node {
  return isExpression(node) ? ast.estree.unwrap(node) : node;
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

export function canHold(conditions: Conditions, known: Conditions): boolean {
  return conditions.every(({ test, holds }) => findAnswer(test, known) !== !holds);
}

export function toConditionsKey(conditions: Conditions): string {
  return JSON.stringify(
    conditions.map(({ test, holds }) => [test.subject, formatCondition({ test, holds })]),
  );
}

export function formatConditions(conditions: Conditions): string {
  return conditions.map((condition) => `\`${formatCondition(condition)}\``).join(" and ");
}

function formatCondition({ test, holds }: Condition): string {
  const { question, text, operand, opposite } = test;

  switch (question.kind) {
    case "truthy":
      return holds ? text : opposite;
    case "nullish":
      return `${operand} ${holds ? "==" : "!="} null`;
    case "equals":
      return `${operand} ${holds ? "===" : "!=="} ${formatConstant(question.constant)}`;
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

function findAnswer({ subject, question }: Test, known: Conditions): boolean | null {
  const related = known.filter(({ test }) => test.subject === subject);

  const values = [question, ...related.map(({ test }) => test.question)]
    .flatMap((each) => (each.kind === "equals" ? [each.constant] : []))
    .concat(EXAMPLE_VALUES)
    .filter((value) => {
      return related.every(({ test, holds }) => isTrueFor(test.question, value) === holds);
    });

  const [answer, ...others] = new Set(values.map((value) => isTrueFor(question, value)));
  return others.length === 0 ? answer : null;
}

const EXAMPLE_VALUES: readonly unknown[] = [undefined, null, Number.NaN, {}];

function isTrueFor(question: Question, value: unknown): boolean {
  switch (question.kind) {
    case "truthy":
      return Boolean(value);
    case "nullish":
      return value === null || value === undefined;
    case "equals":
      return value === question.constant;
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
