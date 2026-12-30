import type { MarkedText } from "./condition-marks";

type Answer = { condition: string; isTrue: boolean };

/** The SQL, and the sides of `isNamed ? a : b` that it has. */
export type QueryVersion = MarkedText & { choices: string[] };

const MAX_VERSIONS = 64;

/** Reads a query once for each way its choices can turn out, such as both sides of `isNamed ? a : b`. */
export class QueryVersions {
  private answers: Answer[] = [];
  private readonly sides = new Set<string>();

  /** Returns every SQL that the query can have, or `undefined` when one isn't known or there are too many. */
  list(read: () => MarkedText | undefined): QueryVersion[] | undefined {
    const versions = new Map<string, QueryVersion>();
    this.answers = [];

    for (let count = 0; count < MAX_VERSIONS; count++) {
      this.sides.clear();
      const query = read();

      if (query === undefined) {
        return undefined;
      }

      const known = versions.get(query.text) ?? { ...query, choices: [] };
      versions.set(query.text, { ...known, choices: [...known.choices, ...this.sides] });

      if (!this.goToNext()) {
        return [...versions.values()];
      }
    }

    return undefined;
  }

  addSide(side: string): void {
    this.sides.add(side);
  }

  /** Returns whether the condition is true in this version. The same condition has one answer in a version. */
  pick(condition: string): boolean {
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
