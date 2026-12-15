export interface CompareOptions {
  readonly nullAsOptional: boolean;
  readonly nullAsUndefined: boolean;
  readonly inferLiterals: boolean | readonly ("number" | "string" | "boolean")[];
}

export type Comparison = Readonly<
  | { kind: "equal" | "unsupported-annotation" }
  | { kind: "missing"; fixText: string }
  | { kind: "different"; expectedText: string; actualText: string; fixText: string }
>;

export type ComparableType = Readonly<
  | { kind: "type"; value: string }
  | { kind: "literal"; value: string; base: ComparableType }
  | { kind: "union"; value: readonly ComparableType[] }
  | { kind: "array"; value: ComparableType; syntax?: "array-type" | "type-reference" }
  | {
      kind: "object";
      value: readonly (readonly [key: string, type: ComparableType, optional?: boolean])[];
    }
>;

type Entry = Extract<ComparableType, { kind: "object" }>["value"][number];

interface CompareParams {
  readonly actual: ComparableType | null;
  readonly expected: ComparableType | null;
  readonly hasAnnotation: boolean;
}

type Replacer = string | readonly [string, string];

type TypeTransform = string | readonly Replacer[];

export interface RowTypeOptions {
  readonly nullAsOptional: boolean;
  readonly nullAsUndefined: boolean;
  readonly inferLiterals: boolean | readonly ("number" | "string" | "boolean")[];
  readonly transform?: TypeTransform;
}

interface SetValuesOptions<Target extends { value: unknown }> {
  readonly expected: Target;
  readonly generated: Target;
  readonly values: readonly [Target["value"], Target["value"]];
}

export class AnnotationComparer {
  private readonly display: TypeTextFormatter;
  private readonly writtenDisplay: TypeTextFormatter;
  private readonly comparable: TypeTextFormatter;
  private readonly writtenComparable: TypeTextFormatter;

  constructor(private readonly options: RowTypeOptions) {
    const written = { ...options, ...AS_WRITTEN };
    this.display = new TypeTextFormatter(options, false);
    this.writtenDisplay = new TypeTextFormatter(written, false);
    this.comparable = new TypeTextFormatter(options, true);
    this.writtenComparable = new TypeTextFormatter(written, true);
  }

  compare({ actual, expected, hasAnnotation }: CompareParams): Comparison {
    if (!hasAnnotation) {
      return actual === null ? EQUAL : { kind: "missing", fixText: this.formatFixText(actual) };
    }

    if (expected === null) {
      return { kind: "unsupported-annotation" };
    }

    if (actual !== null && this.isMatch(actual, expected)) {
      return EQUAL;
    }

    const fixText = actual === null ? "" : this.formatFixText(actual);

    return {
      kind: "different",
      expectedText: this.writtenDisplay.format(expected),
      actualText: actual === null ? "No result columns" : fixText,
      fixText,
    };
  }

  toComparableText(target: ComparableType): string {
    return this.comparable.format(target);
  }

  private isMatch(actual: ComparableType, expected: ComparableType) {
    const [left, right] = this.compareAny(this.mergeAny(expected), this.mergeAny(actual));
    const expectedText = this.writtenComparable.format(left).replace(/'/g, '"');
    const actualText = this.comparable.format(right).replace(/'/g, '"');
    return expectedText === this.toTypeText(actualText);
  }

  private formatFixText(target: ComparableType): string {
    return this.toTypeText(this.display.format(target));
  }

  private toTypeText(text: string): string {
    const { transform } = this.options;

    if (transform === undefined) {
      return text;
    }

    if (typeof transform === "string") {
      return this.applyReplacer(text, transform);
    }

    return transform.reduce<string>(
      (result, replacer) => this.applyReplacer(result, replacer),
      text,
    );
  }

  private applyReplacer(text: string, replacer: Replacer): string {
    if (typeof replacer === "string") {
      return replacer.replace("{type}", () => text);
    }

    const [pattern, replacement] = replacer;
    return text.replace(new RegExp(pattern, "g"), replacement);
  }

  private mergeAny(target: ComparableType): ComparableType {
    switch (target.kind) {
      case "type":
        return target;
      case "literal":
        return { ...target, base: this.mergeAny(target.base) };
      case "array":
        return { ...target, value: this.mergeAny(target.value) };
      case "object":
        return {
          kind: "object",
          value: target.value.map(([key, value, optional]) => {
            return [key, this.mergeAny(value), optional];
          }),
        };
      case "union": {
        const members = target.value.map((member) => this.mergeAny(member));
        return members.some(isAny) ? ANY : { kind: "union", value: members };
      }
    }
  }

  private compareAny(
    expected: ComparableType,
    generated: ComparableType,
  ): readonly [ComparableType, ComparableType] {
    if (isAny(expected) || isAny(generated)) {
      return [ANY, ANY];
    }

    if (expected.kind === "array" && generated.kind === "array") {
      const values = this.compareAny(expected.value, generated.value);
      return this.setValues({ expected, generated, values });
    }

    if (expected.kind === "object" && generated.kind === "object") {
      const values = this.compareEntries(expected.value, generated.value);
      return this.setValues({ expected, generated, values });
    }

    if (expected.kind === "union" && generated.kind === "union") {
      const values = this.compareMembers(expected.value, generated.value);
      return this.setValues({ expected, generated, values });
    }

    if (expected.kind === "literal" && generated.kind === "literal") {
      const [left, right] = this.compareAny(expected.base, generated.base);

      return [
        { ...expected, base: left },
        { ...generated, base: right },
      ];
    }

    return [expected, generated];
  }

  private setValues<Target extends { value: unknown }>({
    expected,
    generated,
    values,
  }: SetValuesOptions<Target>): readonly [Target, Target] {
    const [left, right] = values;

    return [
      { ...expected, value: left },
      { ...generated, value: right },
    ];
  }

  private compareEntries(expected: readonly Entry[], generated: readonly Entry[]) {
    const counterparts = new Map(
      generated.map((entry) => {
        const [key] = entry;
        return [key, entry];
      }),
    );

    const aligned = new Map(counterparts);

    const expectedEntries = expected.map(([key, value, optional]): Entry => {
      const counterpart = counterparts.get(key);

      if (counterpart === undefined) {
        return [key, value, optional];
      }

      const [, counterpartValue, counterpartOptional] = counterpart;
      const [left, right] = this.compareAny(value, counterpartValue);
      aligned.set(key, [key, right, counterpartOptional]);
      return [key, left, optional];
    });

    return [expectedEntries, [...aligned.values()]] as const;
  }

  private compareMembers(
    expected: readonly ComparableType[],
    generated: readonly ComparableType[],
  ) {
    const generatedMembers = [...generated];
    const paired = new Set<number>();

    const expectedMembers = expected.map((member) => {
      const match = generatedMembers.findIndex((candidate, index) => {
        return !paired.has(index) && candidate.kind === member.kind;
      });

      if (match === -1) {
        return member;
      }

      paired.add(match);
      const [left, right] = this.compareAny(member, generatedMembers[match]);
      generatedMembers[match] = right;
      return left;
    });

    return [expectedMembers, generatedMembers] as const;
  }
}

const ANY: ComparableType = { kind: "type", value: "any" };
const EQUAL: Comparison = { kind: "equal" };
const AS_WRITTEN = { nullAsOptional: false, nullAsUndefined: false } as const;

class TypeTextFormatter {
  constructor(
    private readonly options: CompareOptions,
    private readonly comparable: boolean,
  ) {}

  format(target: ComparableType): string {
    const { comparable } = this;

    switch (target.kind) {
      case "literal": {
        const value = this.shouldInferLiteral(target.base)
          ? target.value
          : this.format(target.base);

        return value === "null" ? this.getNullText() : value;
      }
      case "type":
        if (isNull(target)) {
          return this.getNullText();
        }

        return comparable ? target.value.replace(/"/g, "'") : target.value;
      case "union": {
        const members = target.value.map((member) => this.format(member));
        return [...new Set(comparable ? members.sort() : members)].join(" | ");
      }
      case "array": {
        const element = wrapElement(target.value, this.format(target.value));

        if (comparable && target.syntax === "type-reference") {
          return `Array<${element}>`;
        }

        return `${element}[]`;
      }
      case "object":
        return this.formatObject(target.value);
    }
  }

  private formatObject(entries: readonly Entry[]): string {
    if (entries.length === 0) {
      return "{ }";
    }

    const { comparable } = this;

    const fields = entries.map((entry) => {
      const [key, type] = entry;
      const name = comparable ? key : quoteKey(key);
      return `${name}${this.getOptionalMark(entry)}: ${this.format(type)}`;
    });

    return comparable ? `{ ${fields.sort().join(";")} }` : `{ ${fields.join("; ")} }`;
  }

  private shouldInferLiteral(base: ComparableType) {
    const { inferLiterals } = this.options;

    if (base.kind !== "type" || inferLiterals === true) {
      return true;
    }

    return Array.isArray(inferLiterals) && inferLiterals.some((kind) => kind === base.value);
  }

  private getNullText() {
    return this.options.nullAsUndefined ? "undefined" : "null";
  }

  private getOptionalMark(entry: Entry): string {
    const [, type, optional] = entry;
    return optional === true || (this.options.nullAsOptional && isNullable(type)) ? "?" : "";
  }
}

function isAny(target: ComparableType) {
  return target.kind === "type" && target.value === "any";
}

function isNull(target: ComparableType) {
  return target.kind === "type" && target.value === "null";
}

function isNullable(target: ComparableType): boolean {
  return target.kind === "union" ? target.value.some(isNull) : isNull(target);
}

function wrapElement(element: ComparableType, text: string): string {
  return element.kind === "union" && text.includes("|") ? `(${text})` : text;
}

export function quoteKey(key: string): string {
  return /^[A-Za-z_]\w*$/.test(key) ? key : `'${key.replace(/['\\]/g, "\\$&")}'`;
}
