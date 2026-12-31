import {
  buildUnion,
  countOperands,
  type Fields,
  matchTypes,
  parse,
  toDoubleQuoted,
  type Type,
} from "./type-parser";
import { RowTypeMerger } from "./row-types";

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
  | { kind: "type"; value: string; opaque?: true }
  | { kind: "literal"; value: string; base: ComparableType }
  | { kind: "union"; value: readonly ComparableType[] }
  | { kind: "array"; value: ComparableType; syntax?: "array-type" | "type-reference" }
  | { kind: "tuple"; value: readonly ComparableType[] }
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

export class AnnotationComparer {
  private readonly display: TypeTextFormatter;
  private readonly compact: TypeTextFormatter;

  constructor(private readonly options: RowTypeOptions) {
    this.display = new TypeTextFormatter(options, "display");
    this.compact = new TypeTextFormatter(options, "compact");
  }

  compare({ actual, expected, hasAnnotation }: CompareParams): Comparison {
    if (!hasAnnotation) {
      return actual === null
        ? EQUAL
        : { kind: "missing", fixText: this.formatRows(actual, this.display) };
    }

    if (expected === null) {
      return { kind: "unsupported-annotation" };
    }

    const { inferLiterals, transform } = this.options;
    const written = new TypeTextFormatter({ ...AS_WRITTEN, inferLiterals }, "annotation");

    const annotation =
      expected.kind === "type" && expected.opaque ? null : written.parseType(expected);

    const transformed = transform !== undefined;
    const inferred = actual && !transformed ? this.display.parseType(actual) : null;

    if (matchTypes(annotation, inferred)) {
      return EQUAL;
    }

    const fixText = actual === null ? "" : this.formatRows(actual, this.display);

    const otherTexts = this.listOtherTexts(actual);
    const texts = inferred === null && actual ? [fixText, ...otherTexts] : otherTexts;

    if (texts.some((text) => matchTypes(annotation, parse(text)))) {
      return EQUAL;
    }

    if (actual && transformed) {
      const compact = this.formatRows(actual, this.compact);

      if (compact !== fixText && matchTypes(annotation, parse(compact))) {
        return EQUAL;
      }
    }

    const expectedText = written.format(expected);

    if (actual !== null && [fixText, ...otherTexts].includes(expectedText)) {
      return EQUAL;
    }

    return {
      kind: "different",
      expectedText,
      actualText: actual === null ? "No result columns" : fixText,
      fixText,
    };
  }

  toComparableText(target: ComparableType): string {
    return this.compact.format(target);
  }

  private listOtherTexts(actual: ComparableType | null): readonly string[] {
    const merger = new RowTypeMerger((type) => this.toComparableText(type));
    const row = merger.mergeColumns(actual);

    return actual === null || row === null
      ? []
      : [
          this.transform(`(${this.display.format(actual)})`),
          this.transform(this.display.format(row)),
        ];
  }

  private formatRows(target: ComparableType, formatter: TypeTextFormatter): string {
    const members = target.kind === "union" ? target.value : [target];
    const texts = members.map((member) => this.transform(formatter.format(member)));
    return [...new Set(texts)].join(" | ");
  }

  private transform(text: string): string {
    const { transform } = this.options;

    for (const step of typeof transform === "string" ? [transform] : (transform ?? [])) {
      if (typeof step === "string") {
        text = step.replaceAll("{type}", () => text);
      } else {
        const [pattern, replacement] = step;
        text = text.replace(new RegExp(pattern, "g"), replacement);
      }
    }

    return text;
  }
}

const GROUPED_KINDS = new Set<ComparableType["kind"]>(["type", "union"]);
const EQUAL: Comparison = { kind: "equal" };
const AS_WRITTEN = { nullAsOptional: false, nullAsUndefined: false } as const;

export function formatAnnotation(target: ComparableType): string {
  return new TypeTextFormatter({ ...AS_WRITTEN, inferLiterals: true }, "annotation").format(target);
}

class TypeTextFormatter {
  private readonly objects = new WeakMap<ComparableType, Type>();
  private readonly texts = new WeakMap<ComparableType, string>();

  constructor(
    private readonly options: CompareOptions,
    private readonly form: "annotation" | "display" | "compact",
  ) {}

  parseType(target: ComparableType): Type | null {
    switch (target.kind) {
      case "object": {
        const cached = this.objects.get(target);

        if (cached) {
          return cached;
        }

        const fields: Fields = new Map();

        for (const entry of target.value) {
          const [key, child] = entry;
          const type = this.parseType(child);

          if (type === null || fields.has(key)) {
            return null;
          }

          fields.set(key, { type, optional: this.isOptional(entry) });
        }

        const result = { kind: "object", fields } as const;
        this.objects.set(target, result);
        return result;
      }

      case "array": {
        const element = this.parseType(target.value);
        return element === null ? null : { kind: "array", element };
      }

      case "tuple": {
        const types = target.value.map((element) => this.parseType(element));

        return types.every((type) => type !== null)
          ? { kind: "tuple", elements: types.map((type) => ({ type, name: null })) }
          : null;
      }

      case "union": {
        const members = target.value.map((member) => this.parseType(member));
        return members.every((member) => member !== null) ? buildUnion(members) : null;
      }
      case "type":
        return target.opaque ? target.value : parse(this.format(target));
      case "literal":
        return parse(this.format(target));
    }
  }

  format(target: ComparableType): string {
    const comparable = this.form === "compact";

    switch (target.kind) {
      case "literal":
      case "type": {
        if (target.kind === "literal" && !this.shouldInferLiteral(target.base)) {
          return this.format(target.base);
        }

        if (target.value === "null") {
          return this.options.nullAsUndefined ? "undefined" : "null";
        }

        return comparable ? toDoubleQuoted(target.value) : target.value;
      }
      case "union": {
        const members = target.value.map((member) => {
          const text = this.format(member);
          const split = member.kind === "type" && countOperands(text) === null;
          return split ? `(${text})` : text;
        });

        return [...new Set(comparable ? members.sort() : members)].join(" | ");
      }
      case "array": {
        const text = this.format(target.value);
        const grouped = GROUPED_KINDS.has(target.value.kind) && countOperands(text) !== 1;
        const element = grouped ? `(${text})` : text;

        if (comparable && target.syntax === "type-reference") {
          return `Array<${element}>`;
        }

        return `${element}[]`;
      }
      case "tuple":
        return `[${target.value.map((element) => this.format(element)).join(", ")}]`;
      case "object": {
        const cached = this.texts.get(target);

        if (cached !== undefined) {
          return cached;
        }

        const text = this.formatObject(target.value);
        this.texts.set(target, text);
        return text;
      }
    }
  }

  private formatObject(entries: readonly Entry[]): string {
    if (entries.length === 0) {
      return "{ }";
    }

    const comparable = this.form === "compact";

    const fields = entries.map((entry) => {
      const [key, type] = entry;
      const name = this.getPropertyName(key);
      const text = this.format(type);
      return `${name}${this.isOptional(entry) ? "?" : ""}: ${text}`;
    });

    return comparable ? `{ ${fields.sort().join(";")} }` : `{ ${fields.join("; ")} }`;
  }

  private getPropertyName(key: string) {
    return this.form === "annotation" && /[\r\n]/.test(key) ? JSON.stringify(key) : quoteKey(key);
  }

  private shouldInferLiteral(base: ComparableType) {
    const { inferLiterals } = this.options;

    if (base.kind !== "type" || inferLiterals === true) {
      return true;
    }

    return Array.isArray(inferLiterals) && inferLiterals.some((kind) => kind === base.value);
  }

  private isOptional(entry: Entry) {
    const [, type, optional] = entry;
    return optional === true || (this.options.nullAsOptional && isNullable(type));
  }
}

function isNull(target: ComparableType) {
  return target.kind === "type" && target.value === "null";
}

function isNullable(target: ComparableType): boolean {
  return target.kind === "union" ? target.value.some(isNull) : isNull(target);
}

export function quoteKey(key: string): string {
  return /^[A-Za-z_]\w*$/.test(key) ? key : `'${key.replace(/['\\]/g, "\\$&")}'`;
}
