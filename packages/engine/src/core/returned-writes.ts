import { type MergeAction, ast } from "./ast";
import { callRules } from "./calls";
import type { CatalogRelationColumn } from "./catalog";
import { joins } from "./joins";
import type { NamespaceItem } from "./relations";
import type { InsertedLookup } from "./rule-returning";
import { type BuiltinCall, type RejectedKey, listBuiltins } from "./rules";
import { type ColumnSource, type ExpressionScope, scopes } from "./scope";
import { findReturnedWrites, listInsertFills } from "./writes";

export interface ConflictRows {
  readonly stored: NamespaceItem;
  readonly excluded: NamespaceItem;
}

interface WrittenColumn {
  readonly column: CatalogRelationColumn;
  readonly builtins: readonly BuiltinCall[];
}

interface StatementWritesOptions {
  readonly scope: ExpressionScope;
  readonly before: ExpressionScope | null;
  readonly inserted: InsertedLookup | undefined;
  readonly conflict: ConflictRows | null;
  readonly modified: readonly NamespaceItem[];
  readonly updated: readonly NamespaceItem[];
  readonly sources: readonly NamespaceItem[];
}

interface BuildConflictScopeOptions {
  readonly scope: ExpressionScope;
  readonly conflict: ConflictRows;
  readonly inserted: readonly WrittenColumn[];
}

interface ListNonNullWriteOptions {
  readonly scope: ExpressionScope;
  readonly column: CatalogRelationColumn;
  readonly source: ColumnSource | null;
}

export function listWrittenKeys(options: StatementWritesOptions): readonly RejectedKey[] {
  const [first = [], ...rest] = listBranchWrites(options);
  const written = rest.reduce(keepCommonWrites, first);
  return [...options.modified, ...options.updated].flatMap((row) => listRowKeys(row, written));
}

type BranchWrites = readonly WrittenColumn[];

function listBranchWrites(options: StatementWritesOptions): readonly BranchWrites[] {
  const { scope, before, conflict } = options;
  const actions = ast.listMergeActions(scope.query);

  if (actions.length > 0) {
    return actions.flatMap((action) => listBranchWrites(toActionOptions(options, action)));
  }

  const writes = findReturnedWrites({ ...scope, body: scope.query });

  if (writes === null) {
    return [[]];
  }

  const { relation, updates } = writes;

  const inserted = relation.columns.flatMap((column) => {
    return listNonNullWrite({
      scope,
      column,
      source: options.inserted?.(relation, column.name) ?? null,
    });
  });

  const branches = scope.kind === "insert" ? [inserted] : [];

  if (updates === null) {
    return branches;
  }

  const read = conflict === null ? before : buildConflictScope({ scope, conflict, inserted });

  const updated = relation.columns.flatMap((column) => {
    const node = updates.find((fill) => fill.name === column.name)?.value;
    const source = read === null ? null : ({ kind: "expression", scope: read, node } as const);
    return listNonNullWrite({ scope, column, source });
  });

  return [...branches, updated];
}

function toActionOptions(
  options: StatementWritesOptions,
  { matchKind, statement: [kind, query] }: MergeAction,
): StatementWritesOptions {
  const { scope, modified, sources } = options;
  const source = ast.findOptionalSource(scope.query);
  const matched = joins.keepMatchedRows(scope, source === undefined ? [] : [source]);
  const reads = { source: matchKind !== BY_SOURCE, target: matchKind !== BY_TARGET };
  const namespace = [...(reads.source ? sources : []), ...(reads.target ? modified : [])];
  const before = { ...matched, namespace };
  const [row = []] = kind === "insert" ? listInsertFills(scope.catalog, query) : [];

  const inserted: InsertedLookup = (_, name) => {
    const node = row.find((fill) => fill.name === name)?.value;
    return { kind: "expression", scope: before, node };
  };

  return { ...options, scope: { ...scope, kind, query }, before, inserted };
}

const BY_SOURCE = "MERGE_WHEN_NOT_MATCHED_BY_SOURCE";
const BY_TARGET = "MERGE_WHEN_NOT_MATCHED_BY_TARGET";

function keepCommonWrites(written: BranchWrites, others: BranchWrites): BranchWrites {
  return written.flatMap(({ column, builtins }) => {
    const other = others.find((write) => write.column === column);
    return other === undefined ? [] : [{ column, builtins: [...builtins, ...other.builtins] }];
  });
}

function buildConflictScope({ scope, conflict, inserted }: BuildConflictScopeOptions) {
  const { stored, excluded } = conflict;

  const proposed = scopes.addNarrowedKeys({
    scope: { ...scope, namespace: [stored, excluded] },
    keys: listRowKeys(excluded, inserted),
    by: "write",
  });

  const keys = callRules.listNullRejected(proposed, scope.query.onConflictClause?.whereClause);
  return scopes.addNarrowedKeys({ scope: proposed, keys, by: "where" });
}

function listNonNullWrite({ scope, column, source }: ListNonNullWriteOptions): WrittenColumn[] {
  const nullability = scopes.resolveSourceNullability(scope, source);
  const type = scope.builtins.resolveSourceType(source);
  const isSafe = scope.builtins.canAssignSafely(type, column.typeOid);

  return nullability.kind === "nonnull" && isSafe
    ? [{ column, builtins: listBuiltins(nullability) }]
    : [];
}

function listRowKeys(row: NamespaceItem, written: readonly WrittenColumn[]): RejectedKey[] {
  return row.slots.flatMap(({ name, target }) => {
    const write = written.find(({ column }) => column.name === name);

    return target === null || write === undefined
      ? []
      : [{ key: scopes.toTargetKey(target), builtins: write.builtins }];
  });
}
