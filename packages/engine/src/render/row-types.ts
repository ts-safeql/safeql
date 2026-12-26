import type { ComparableType } from "./compare";

type RowType = Extract<ComparableType, { kind: "object" }>;

export class RowTypeMerger {
  constructor(private readonly toText: (type: ComparableType) => string) {}

  merge(rows: readonly (ComparableType | null)[]): ComparableType | null {
    const returned = rows.filter((row) => row !== null);

    const members = returned.filter((row, index) => {
      return !returned.some((other, position) => {
        const isKeptInstead = position < index || !this.hasType(row, other);
        return position !== index && isKeptInstead && this.hasType(other, row);
      });
    });

    const [first = null] = members;
    return members.length > 1 ? { kind: "union", value: members } : first;
  }

  mergeColumns(rows: ComparableType | null): ComparableType | null {
    if (rows?.kind !== "union" || !rows.value.every(isRowType)) {
      return null;
    }

    const columns = rows.value.flatMap(({ value }) => value);
    const names = [...new Set(columns.map(([name]) => name))];

    const value = names.map((name) => {
      const found = columns.filter(([other]) => other === name);
      const isAlwaysThere = found.length === rows.value.length;
      const isOptional = !isAlwaysThere || found.some(([, , optional]) => optional);
      const types = found.flatMap(([, type]) => (type.kind === "union" ? type.value : [type]));
      return [name, this.merge(types) ?? { kind: "union", value: types }, isOptional] as const;
    });

    return { kind: "object", value };
  }

  widenColumns(row: ComparableType, annotation: ComparableType): ComparableType {
    if (annotation.kind === "array") {
      return this.widenColumns(row, annotation.value);
    }

    if (row.kind !== "object" || annotation.kind !== "object") {
      return row;
    }

    const value = row.value.map((column) => {
      const [name, type] = column;

      const wider = annotation.value.find(([other, wide]) => {
        return other === name && this.isWider(wide, type);
      });

      return wider ?? column;
    });

    return { kind: "object", value };
  }

  hasType(wide: ComparableType, narrow: ComparableType): boolean {
    const wideText = this.toText(wide);

    if (["any", "unknown", this.toText(narrow)].includes(wideText)) {
      return true;
    }

    if (narrow.kind === "union") {
      return narrow.value.every((member) => this.hasType(wide, member));
    }

    if (wide.kind === "union") {
      return wide.value.some((member) => this.hasType(member, narrow));
    }

    if (narrow.kind === "literal") {
      return this.hasType(wide, narrow.base);
    }

    if (wide.kind === "type" && narrow.kind === "type") {
      return wide.value === "string" && STRING_LITERAL.test(narrow.value);
    }

    if (wide.kind === "array" && narrow.kind === "array") {
      return this.hasType(wide.value, narrow.value);
    }

    return wide.kind === "object" && narrow.kind === "object" && this.hasColumns(wide, narrow);
  }

  private isWider(type: ComparableType, other: ComparableType): boolean {
    return this.hasType(type, other) && !this.hasType(other, type);
  }

  private hasColumns(wide: RowType, narrow: RowType): boolean {
    const columns = sortColumns(narrow);

    return (
      wide.value.length === columns.length &&
      sortColumns(wide).every(([name, type, optional = false], index) => {
        const [narrowName, narrowType, narrowOptional = false] = columns[index];

        return name === narrowName && optional === narrowOptional && this.hasType(type, narrowType);
      })
    );
  }
}

const STRING_LITERAL = /^'(?:[^'\\]|\\.)*'$/;

function isRowType(type: ComparableType): type is RowType {
  return type.kind === "object";
}

function sortColumns({ value }: RowType): RowType["value"] {
  return value.toSorted(([first], [second]) => Number(first > second) - Number(first < second));
}
