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
      return [name, this.mergeTypes(found.map(([, type]) => type)), isOptional] as const;
    });

    return { kind: "object", value };
  }

  private mergeTypes(types: readonly ComparableType[]): ComparableType {
    const members = types.flatMap((type) => (type.kind === "union" ? type.value : [type]));
    const unique = new Map(members.map((member) => [this.toText(member), member]));
    const [first, ...others] = unique.values();
    return others.length === 0 ? first : { kind: "union", value: [first, ...others] };
  }

  hasType(wide: ComparableType, narrow: ComparableType): boolean {
    if (this.toText(wide) === this.toText(narrow)) {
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

    if (wide.kind === "array" && narrow.kind === "array") {
      return this.hasType(wide.value, narrow.value);
    }

    return wide.kind === "object" && narrow.kind === "object" && this.hasColumns(wide, narrow);
  }

  private hasColumns(wide: RowType, narrow: RowType): boolean {
    const columns = sortColumns(narrow);

    return (
      wide.value.length === columns.length &&
      sortColumns(wide).every(([name, type, optional], index) => {
        const [narrowName, narrowType, narrowOptional] = columns[index];

        return name === narrowName && optional === narrowOptional && this.hasType(type, narrowType);
      })
    );
  }
}

function isRowType(type: ComparableType): type is RowType {
  return type.kind === "object";
}

function sortColumns({ value }: RowType): RowType["value"] {
  return value.toSorted(([first], [second]) => Number(first > second) - Number(first < second));
}
