import { callRules } from "./calls";
import type { CatalogRelationColumn } from "./catalog";
import type { NamespaceItem } from "./relations";
import type { InsertedLookup } from "./rule-returning";
import { type BuiltinCall, type RejectedKey, listBuiltins } from "./rules";
import { type ColumnSource, type ExpressionScope, scopes } from "./scope";
import { findReturnedWrites } from "./writes";

export interface ConflictRows {
  readonly stored: NamespaceItem;
  readonly excluded: NamespaceItem;
}

interface WrittenColumn {
  readonly column: CatalogRelationColumn;
  readonly builtins: readonly BuiltinCall[];
}

interface ListWrittenKeysOptions {
  readonly scope: ExpressionScope;
  readonly before: ExpressionScope | null;
  readonly inserted: InsertedLookup | undefined;
  readonly conflict: ConflictRows | null;
  readonly returned: readonly NamespaceItem[];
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

export function listWrittenKeys(options: ListWrittenKeysOptions): readonly RejectedKey[] {
  const { scope, before, conflict, returned } = options;
  const writes = findReturnedWrites({ ...scope, body: scope.query });

  if (writes === null) {
    return [];
  }

  const { relation, updates } = writes;

  const inserted = relation.columns.flatMap((column) => {
    const source = options.inserted?.(relation, column.name) ?? null;

    return scope.kind === "update"
      ? [{ column, builtins: [] }]
      : listNonNullWrite({ scope, column, source });
  });

  const read = conflict === null ? before : buildConflictScope({ scope, conflict, inserted });

  const listUpdated = ({ column, builtins }: WrittenColumn) => {
    if (read === null) {
      return [];
    }

    const node = updates?.find((fill) => fill.name === column.name)?.value;
    const source = { kind: "expression", scope: read, node } as const;
    const updated = listNonNullWrite({ scope, column, source });
    return updated.map((write) => ({ column, builtins: [...builtins, ...write.builtins] }));
  };

  const written = updates === null ? inserted : inserted.flatMap(listUpdated);
  return returned.flatMap((row) => listRowKeys(row, written));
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
