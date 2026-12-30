import type { ast } from "@ts-safeql/plugin-utils";

export type Value = ast.StaticValue | undefined;

type Answer = { condition: string; isTrue: boolean };

type Condition = {
  /** The expression that the condition is about, such as `kind` in `kind === "a"`. */
  subject: string;
  test: string;
  /** Every value that the subject can have, when its type names them. */
  values?: Value[];
  isMatch: (value: Value) => boolean;
};

const MAX_VERSIONS = 64;

/** Reads a query once for each way its choices can turn out, such as both sides of `isNamed ? a : b`. */
export class QueryVersions {
  private answers: Answer[] = [];
  /** The values that each subject can still have in this version. */
  private readonly values = new Map<string, Value[]>();

  /** Returns every SQL that the query can have, or `undefined` when one isn't known or there are too many. */
  list(read: () => string | undefined): string[] | undefined {
    const texts = new Set<string>();
    this.answers = [];

    for (let count = 0; count < MAX_VERSIONS; count++) {
      this.values.clear();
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

  /** Returns the answer in this version, which fits the earlier answers about the same subject. */
  answer({ subject, test, values, isMatch }: Condition): boolean {
    const possible = this.values.get(subject) ?? values;

    if (possible === undefined) {
      return this.pick(`${subject} ${test}`);
    }

    const matching = possible.filter(isMatch);
    const others = possible.filter((value) => !isMatch(value));

    if (matching.length === 0 || others.length === 0) {
      return others.length === 0;
    }

    const isTrue = this.pick(`${subject} ${test}`);
    this.values.set(subject, isTrue ? matching : others);
    return isTrue;
  }

  /** Sets the value that a subject has in this version, for one whose type doesn't name its values. */
  setValue(subject: string, value: Value): void {
    this.values.set(subject, [value]);
  }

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
