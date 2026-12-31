import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { javascript, typescriptLanguage } from "@codemirror/lang-javascript";
import {
  keywordCompletionSource,
  PostgreSQL,
  schemaCompletionSource,
  type SQLNamespace,
} from "@codemirror/lang-sql";
import { syntaxTree } from "@codemirror/language";
import type { EditorState, Extension, TransactionSpec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { parseMixed, type SyntaxNode, type SyntaxNodeRef } from "@lezer/common";
import type { DatabaseColumn, DatabaseTable } from "./checker/tables";
import { findJoinConditions, type QueryTable, readQueryTables } from "./query-tables";

const BEFORE_TABLE = /\b(?:from|join|into|update)\s+$/i;
const BEFORE_JOINED_TABLE = /\bjoin\s+$/i;
const BEFORE_CONDITION = /\bon\s+$/i;
const BEFORE_COLUMN =
  /(?:\b(?:select|distinct|where|and|or|not|on|by|having|set|returning)|,)\s+$/i;

/** TypeScript with SQL inside the `sql` tag, and suggestions from the tables of the database. */
export class SqlSuggestions {
  readonly extension: Extension = [
    typescriptWithSql,
    javascript({ typescript: true }).support,
    EditorView.inputHandler.of((view, _from, _to, text) => {
      const change = text === "`" && insertBacktick(view.state);

      if (change) {
        view.dispatch(change);
      }

      return Boolean(change);
    }),
    [
      keywordCompletionSource(PostgreSQL, true),
      (context: CompletionContext) => this.suggestMembers(context),
      (context: CompletionContext) => this.suggestNames(context),
    ].map((autocomplete) => PostgreSQL.language.data.of({ autocomplete })),
  ];

  private tables: readonly DatabaseTable[] = [];
  private memberSource = schemaCompletionSource({ dialect: PostgreSQL, schema: {} });

  useTables(tables: readonly DatabaseTable[]): void {
    this.tables = tables;

    const schema: SQLNamespace = Object.fromEntries(
      tables.map(({ name, columns }) => [
        name,
        columns.map((column, index) => createColumn(column, index, column.type)),
      ]),
    );

    this.memberSource = schemaCompletionSource({ dialect: PostgreSQL, schema });
  }

  private suggestMembers(context: CompletionContext) {
    if (!context.matchBefore(/\.\w*/)) {
      return null;
    }

    return this.memberSource(context);
  }

  private suggestNames(context: CompletionContext): CompletionResult | null {
    const { state, pos } = context;
    const from = context.matchBefore(/\w+/)?.from ?? pos;
    const before = state.sliceDoc(findQuery(context).from, from);
    const isTyping = from < pos || context.explicit;

    if (before.endsWith(".") || isInText(context)) {
      return null;
    }

    if (!isTyping && !BEFORE_TABLE.test(before) && !BEFORE_COLUMN.test(before)) {
      return null;
    }

    return { from, options: this.listNames(context, before), validFor: /^\w*$/ };
  }

  private listNames(context: CompletionContext, before: string): Completion[] {
    const { from, to } = findQuery(context);
    const used = readQueryTables(context.state.sliceDoc(from, to), this.tables);

    if (BEFORE_JOINED_TABLE.test(before)) {
      return [...this.listJoins(used), ...this.tables.map(createTable)];
    }

    if (BEFORE_TABLE.test(before)) {
      return this.tables.map(createTable);
    }

    const conditions = BEFORE_CONDITION.test(before)
      ? listConditions(readQueryTables(before, this.tables))
      : [];

    return [...conditions, ...this.listColumns(used), ...used.map(createQueryTable)];
  }

  private listJoins(used: readonly QueryTable[]): Completion[] {
    const names = new Set(used.map(({ name }) => name));

    return this.tables
      .filter(({ sql }) => !names.has(sql))
      .flatMap((table) => {
        const joined = { table, name: table.sql };
        const conditions = used.flatMap((other) => findJoinConditions(other, joined));
        return conditions.map((condition) => createJoin(`${table.sql} ON ${condition}`));
      });
  }

  private listColumns(used: readonly QueryTable[]): Completion[] {
    if (used.length === 0) {
      return this.tables.flatMap(({ name, columns }) => {
        return columns.map((column, index) => {
          return createColumn(column, index, `${column.type} in ${name}`);
        });
      });
    }

    return used.flatMap(({ table, name }) => {
      return table.columns.map((column, index) => {
        const owners = used.filter((other) =>
          other.table.columns.some(({ sql }) => sql === column.sql),
        );
        const sql = owners.length > 1 ? `${name}.${column.sql}` : column.sql;
        const detail = used.length > 1 ? `${column.type} in ${name}` : column.type;
        return createColumn({ ...column, sql }, index, detail);
      });
    });
  }
}

/** The editor closes brackets and quotes itself, but not a backtick after a name such as `sql`. */
export function insertBacktick(state: EditorState): TransactionSpec | undefined {
  const { empty, head } = state.selection.main;
  const template = syntaxTree(state).resolve(head, -1);
  const userEvent = "input.type";

  if (template.name === "TemplateString" && template.to === head + 1 && isClosed(template)) {
    return { selection: { anchor: head + 1 }, userEvent };
  }

  if (empty && /\bsql$/.test(state.sliceDoc(0, head))) {
    return { changes: { from: head, insert: "``" }, selection: { anchor: head + 1 }, userEvent };
  }

  return undefined;
}

const typescriptWithSql = typescriptLanguage.configure({
  wrap: parseMixed((node, input) => {
    const tag = node.node.prevSibling;

    if (
      node.name !== "TemplateString" ||
      !tag ||
      !/(?:^|\.)sql\b/.test(input.read(tag.from, tag.to))
    ) {
      return null;
    }

    return { parser: PostgreSQL.language.parser, overlay: findSqlRanges(node) };
  }),
});

function findSqlRanges({ node }: SyntaxNodeRef) {
  const values = node.getChildren("Interpolation");
  const starts = [node.from + 1, ...values.map(({ to }) => to)];
  const ends = [...values.map(({ from }) => from), isClosed(node) ? node.to - 1 : node.to];

  return starts
    .map((from, index) => ({ from, to: ends[index] }))
    .filter(({ from, to }) => from < to);
}

function isClosed(template: SyntaxNode): boolean {
  return !template.lastChild?.type.isError;
}

function isInText({ state, pos }: CompletionContext): boolean {
  return /String|Comment/.test(syntaxTree(state).resolveInner(pos, -1).name);
}

function findQuery({ state, pos }: CompletionContext) {
  return syntaxTree(state).resolve(pos, -1);
}

function listConditions(tables: readonly QueryTable[]): Completion[] {
  const joined = tables.at(-1);
  const others = tables.slice(0, -1);
  return joined ? others.flatMap((other) => findJoinConditions(other, joined)).map(createJoin) : [];
}

function createColumn({ name, sql }: DatabaseColumn, index: number, detail: string): Completion {
  return { label: name, apply: sql, type: "property", detail, boost: Math.max(1, 50 - index) };
}

function createTable({ name, sql }: DatabaseTable): Completion {
  return { label: name, apply: sql, type: "type", detail: "table" };
}

function createQueryTable({ table, name }: QueryTable): Completion {
  return { ...createTable(table), label: name, apply: name };
}

function createJoin(sql: string): Completion {
  return { label: sql, type: "keyword", detail: "foreign key", boost: 99 };
}
