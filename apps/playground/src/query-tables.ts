import type { DatabaseTable } from "./checker/tables";

/** A table as one query uses it, under its alias when it has one. */
export interface QueryTable {
  readonly table: DatabaseTable;
  readonly name: string;
}

const CLAUSES =
  "where|on|using|set|join|inner|left|right|full|cross|natural|group|order|having|limit|offset|" +
  "fetch|for|window|union|intersect|except|returning|values|default|select|tablesample|do|when";

const NAME = String.raw`[\w$."]+(?:\s+(?:as\s+)?(?!(?:${CLAUSES})\b)[\w$"]+)?`;

const TABLE_LISTS = new RegExp(
  String.raw`\b(?:from|join|into|update|using)\s+(?!(?:${CLAUSES})\b)(${NAME}(?:\s*,\s*${NAME})*)`,
  "gi",
);

export function readQueryTables(query: string, tables: readonly DatabaseTable[]): QueryTable[] {
  const items = [...query.matchAll(TABLE_LISTS)].flatMap(([, list]) => list.split(/\s*,\s*/));

  return items.flatMap((item) => {
    const [sql, alias = sql] = item.split(/\s+(?:as\s+)?/i);
    const table = tables.find((candidate) => candidate.sql === sql || candidate.name === sql);
    return table ? [{ table, name: alias }] : [];
  });
}

/** The conditions that join two tables by their foreign keys, whichever table has the key. */
export function findJoinConditions(first: QueryTable, second: QueryTable): string[] {
  return [...followKeys(first, second), ...followKeys(second, first)];
}

function followKeys(from: QueryTable, to: QueryTable): string[] {
  return from.table.foreignKeys
    .filter(({ table }) => table === to.table.sql)
    .map(({ columns, targetColumns }) => {
      return columns
        .map((column, index) => `${to.name}.${targetColumns[index]} = ${from.name}.${column}`)
        .join(" AND ");
    });
}
