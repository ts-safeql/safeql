type Answer = { condition: string; isTrue: boolean };

/** The SQL, and the sides of `isNamed ? a : b` that it has. */
export type QueryVersion = { text: string; choices: string[] };

const MAX_VERSIONS = 64;

/** Reads a query once for each way its choices can turn out, such as both sides of `isNamed ? a : b`. */
export class QueryVersions {
  private answers: Answer[] = [];
  private readonly sides = new Set<string>();
  private isUnknown = false;

  /** Returns every SQL that the query can have, or `undefined` when one isn't known or there are too many. */
  list(read: () => string | undefined): QueryVersion[] | undefined {
    const choicesByText = new Map<string, string[]>();
    this.answers = [];
    this.isUnknown = false;

    for (let count = 0; count < MAX_VERSIONS; count++) {
      this.sides.clear();
      const text = read();

      if (text === undefined || this.isUnknown) {
        return undefined;
      }

      choicesByText.set(text, [...(choicesByText.get(text) ?? []), ...this.sides]);

      if (!this.goToNext()) {
        return [...choicesByText].map(([text, choices]) => ({ text, choices }));
      }
    }

    return undefined;
  }

  addSide(side: string): void {
    this.sides.add(side);
  }

  /** Leaves the query out, because the code has an answer that isn't known here. */
  leave(): void {
    this.isUnknown = true;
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
