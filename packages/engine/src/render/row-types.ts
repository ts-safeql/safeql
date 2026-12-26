import type { ComparableType } from "./compare";

type RowType = Extract<ComparableType, { kind: "object" }>;

export function mergeRowTypes(rows: readonly (ComparableType | null)[]): ComparableType | null {
  const returned = rows.filter((row) => row !== null);

  const members = returned.filter((row, index) => {
    return !returned.some((other, position) => {
      return position !== index && covers(other, row) && (position < index || !covers(row, other));
    });
  });

  const [first = null] = members;
  return members.length > 1 ? { kind: "union", value: members } : first;
}

function covers(wide: ComparableType, narrow: ComparableType): boolean {
  if (wide.kind !== "object" || narrow.kind !== "object") {
    return false;
  }

  const wideColumns = sortColumns(wide);
  const narrowColumns = sortColumns(narrow);

  return (
    wideColumns.length === narrowColumns.length &&
    wideColumns.every(([name, type], index) => {
      const [narrowName, narrowType] = narrowColumns[index];
      return name === narrowName && hasEveryMember(type, narrowType);
    })
  );
}

function sortColumns(row: RowType) {
  return row.value.toSorted(([first], [second]) => Number(first > second) - Number(first < second));
}

function hasEveryMember(wide: ComparableType, narrow: ComparableType): boolean {
  const members = new Set(listMembers(wide).map(toKey));

  return listMembers(narrow).every((member) => {
    return (
      members.has(toKey(member)) || (member.kind === "literal" && members.has(toKey(member.base)))
    );
  });
}

function listMembers(type: ComparableType): readonly ComparableType[] {
  return type.kind === "union" ? type.value.flatMap(listMembers) : [type];
}

function toKey(type: ComparableType): string {
  return JSON.stringify(type);
}
