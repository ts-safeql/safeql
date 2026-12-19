import { quoteKey } from "./compare";
import {
  countOperands,
  type Field,
  type Fields,
  matchFields,
  matchTypes,
  parse,
  type Type,
} from "./type-parser";

interface RenderParams {
  readonly annotation: string | null;
  readonly query: string | null;
}

type Line = readonly [sign: " " | "-" | "+", depth: number, text: string];

type Noun = readonly [one: string, many: string];

interface Shape {
  readonly fields: Fields;
  readonly arrays: number;
  readonly members: Type[];
}

interface Pair<T> {
  readonly head: string;
  readonly end: string;
  readonly depth: number;
  readonly before: T;
  readonly after: T;
  readonly noun: Noun;
}

interface LinePair {
  readonly depth: number;
  readonly before: string;
  readonly after: string;
}

interface FieldsPair {
  readonly before: Fields;
  readonly after: Fields;
  readonly depth: number;
  readonly noun: Noun;
}

interface KeyPair {
  readonly key: string;
  readonly before: Field | undefined;
  readonly after: Field | undefined;
  readonly depth: number;
}

interface FieldPair {
  readonly key: string;
  readonly before: Field;
  readonly after: Field;
  readonly depth: number;
}

const COLUMN: Noun = ["column", "columns"];
const FIELD: Noun = ["field", "fields"];

export class AnnotationDiffer {
  render({ annotation, query }: RenderParams): string {
    if (query === null) {
      return "The query returns no columns, so it needs no type annotation.";
    }

    if (annotation === null) {
      return this.formatLines([["+", 0, query]]);
    }

    const before = toType(annotation);
    const after = toType(query);

    const lines = this.compareTypes({ head: "", end: "", depth: 0, before, after, noun: COLUMN });

    if (lines.length === 0) {
      return this.formatLines(
        buildPair({ depth: 0, before: formatType(before), after: formatType(after) }),
      );
    }

    return this.formatLines(lines);
  }

  private compareTypes({ head, end, depth, before, after, noun }: Pair<Type>): Line[] {
    const beforeShape = toShape(before);
    const afterShape = toShape(after);

    if (beforeShape === null || afterShape === null) {
      return buildPair({
        depth,
        before: `${head}${formatType(before)}${end}`,
        after: `${head}${formatType(after)}${end}`,
      });
    }

    return this.compareShapes({ head, end, depth, before: beforeShape, after: afterShape, noun });
  }

  private compareShapes({ head, end, depth, before, after, noun }: Pair<Shape>): Line[] {
    const inner = this.compareFields({
      before: before.fields,
      after: after.fields,
      depth: depth + 1,
      noun,
    });

    const changed = inner.some(([sign]) => sign !== " ");
    const same = isSameWrapper(before, after);
    const beforeEnd = `${formatSuffix(before)}${end}`;
    const afterEnd = `${formatSuffix(after)}${end}`;

    if (!changed && same) {
      return [];
    }

    if (!changed) {
      return buildPair({
        depth,
        before: `${head}{ ... }${beforeEnd}`,
        after: `${head}{ ... }${afterEnd}`,
      });
    }

    const close: Line[] = same
      ? [[" ", depth, `}${beforeEnd}`]]
      : buildPair({ depth, before: `}${beforeEnd}`, after: `}${afterEnd}` });

    return [[" ", depth, `${head}{`], ...inner, ...close];
  }

  private compareFields({ before, after, depth, noun }: FieldsPair): Line[] {
    const pairs = mergeKeys(before, after).map((key) => ({
      key,
      before: before.get(key),
      after: after.get(key),
      depth,
    }));

    const changed = pairs.filter((pair) => !isSameKey(pair));
    const lines = changed.flatMap((pair) => this.compareKey(pair));
    const matching = pairs.length - changed.length;

    if (matching === 0) {
      return lines;
    }

    const [one, many] = noun;
    return [[" ", depth, `...${matching} matching ${matching === 1 ? one : many}`], ...lines];
  }

  private compareKey({ key, before, after, depth }: KeyPair): Line[] {
    if (before && after) {
      return this.compareField({ key, before, after, depth });
    }

    const lines: Line[] = [];

    if (before) {
      lines.push(["-", depth, formatField(key, before)]);
    }

    if (after) {
      lines.push(["+", depth, formatField(key, after)]);
    }

    return lines;
  }

  private compareField({ key, before, after, depth }: FieldPair): Line[] {
    if (before.optional !== after.optional) {
      return buildPair({ depth, before: formatField(key, before), after: formatField(key, after) });
    }

    return this.compareTypes({
      head: `${formatKey(key, before.optional)}: `,
      end: ";",
      depth,
      before: before.type,
      after: after.type,
      noun: FIELD,
    });
  }

  private formatLines(lines: readonly Line[]): string {
    const header = "Type annotation doesn't match the query (- annotation, + query):";
    const body = lines.map(([sign, depth, text]) => `${sign} ${"  ".repeat(depth)}${text}`);
    return [header, "", ...body].join("\n");
  }
}

function buildPair({ depth, before, after }: LinePair): Line[] {
  return [
    ["-", depth, before],
    ["+", depth, after],
  ];
}

function mergeKeys(before: Fields, after: Fields): string[] {
  const added = new Map<string | null, string[]>();
  let anchor: string | null = null;

  for (const key of after.keys()) {
    if (before.has(key)) {
      anchor = key;
      continue;
    }

    added.set(anchor, [...(added.get(anchor) ?? []), key]);
  }

  const keys: string[] = [];
  let gap = added.get(null) ?? [];

  for (const key of before.keys()) {
    if (after.has(key)) {
      keys.push(...gap);
      gap = added.get(key) ?? [];
    }

    keys.push(key);
  }

  return [...keys, ...gap];
}

function toType(text: string): Type {
  return parse(text) ?? text;
}

function toShape(type: Type): Shape | null {
  if (typeof type === "string") {
    return null;
  }

  switch (type.kind) {
    case "object":
      return { fields: type.fields, arrays: 0, members: [] };
    case "array": {
      const element = toShape(type.element);

      if (element === null || element.members.length > 0) {
        return null;
      }

      return { ...element, arrays: element.arrays + 1 };
    }
    case "union": {
      const [object, ...others] = type.members.filter((member) => typeof member !== "string");
      const members = type.members.filter((member) => typeof member === "string");
      const shape = object !== undefined && others.length === 0 ? toShape(object) : null;
      return shape && { ...shape, members };
    }
  }
}

function isSameKey({ before, after }: KeyPair): boolean {
  return before !== undefined && after !== undefined && matchFields(before, after);
}

function isSameWrapper(before: Shape, after: Shape): boolean {
  return (
    before.arrays === after.arrays &&
    matchTypes(
      { kind: "union", members: before.members },
      { kind: "union", members: after.members },
    )
  );
}

function formatSuffix({ arrays, members }: Shape): string {
  const unions = members.map((member) => ` | ${formatOperand(member)}`);
  return `${"[]".repeat(arrays)}${unions.join("")}`;
}

function formatField(key: string, field: Field): string {
  return `${formatEntry(key, field)};`;
}

function formatEntry(key: string, field: Field): string {
  return `${formatKey(key, field.optional)}: ${formatType(field.type)}`;
}

function formatKey(key: string, optional: boolean): string {
  return `${quoteKey(key)}${optional ? "?" : ""}`;
}

function formatType(type: Type): string {
  if (typeof type === "string") {
    return formatLeaf(type);
  }

  switch (type.kind) {
    case "object": {
      const fields = [...type.fields].map(([key, field]) => formatEntry(key, field));
      return fields.length === 0 ? "{ }" : `{ ${fields.join("; ")} }`;
    }
    case "array":
      return `${formatOperand(type.element)}[]`;
    case "union":
      return type.members.map(formatOperand).join(" | ");
  }
}

function formatOperand(type: Type): string {
  const text = formatType(type);
  return countOperands(text) === 1 ? text : `(${text})`;
}

function formatLeaf(text: string): string {
  if (!/^"(?:[^"\\]|\\.)*"$/.test(text)) {
    return text;
  }

  const content = text.slice(1, -1).replaceAll('\\"', '"').replaceAll("'", "\\'");
  return `'${content}'`;
}
