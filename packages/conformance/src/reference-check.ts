import { type CatalogSnapshot, type ColumnOrigin, listColumnResolutions } from "@ts-safeql/engine";
import { type ColumnRef, type ParseResult, loadModule, parseSync } from "libpg-query";
import type { ThrowawayDatabaseHandle } from "./db.ts";
import type { TreeNode } from "./node-text.ts";
import { QueryTreeReader, listVariableOrigins } from "./query-tree.ts";

export interface ReferenceReport {
  readonly checked: number;
  readonly unresolved: number;
  readonly undescribed: number;
  readonly mismatches: readonly string[];
}

interface ReferenceStatement {
  readonly id: string;
  readonly sql: string;
}

type ReferenceCheck =
  | { readonly kind: "matched" | "unresolved" | "undescribed"; readonly message?: undefined }
  | { readonly kind: "mismatched"; readonly message: string };

interface CheckStatementOptions {
  readonly statement: ReferenceStatement;
  readonly query: TreeNode | null;
}

export class ReferenceOriginReader {
  private readonly db: ThrowawayDatabaseHandle;
  private readonly snapshot: CatalogSnapshot;

  constructor(db: ThrowawayDatabaseHandle, snapshot: CatalogSnapshot) {
    this.db = db;
    this.snapshot = snapshot;
  }

  async checkReferences(statements: readonly ReferenceStatement[]): Promise<ReferenceReport> {
    await loadModule();
    const queries = await new QueryTreeReader(this.db).loadQueryTrees(statements);

    const checks = statements.flatMap((statement, index) => {
      return this.checkStatement({ statement, query: queries[index] });
    });

    const count = (kind: ReferenceCheck["kind"]) => {
      return checks.filter((check) => check.kind === kind).length;
    };

    return {
      checked: count("matched") + count("mismatched"),
      unresolved: count("unresolved"),
      undescribed: count("undescribed"),
      mismatches: checks.flatMap((check) => check.message ?? []),
    };
  }

  private checkStatement({ statement, query }: CheckStatementOptions): ReferenceCheck[] {
    const tree = parseStatement(statement.sql);
    const variables = query === null ? [] : listVariableOrigins(query);

    if (tree === null) {
      return [];
    }

    const resolutions = listColumnResolutions(tree, this.snapshot);
    const resolved = new Map(resolutions.map(({ location, origin }) => [location, origin]));
    const innermostLast = variables.toSorted((a, b) => a.depth - b.depth);
    const read = new Map(innermostLast.map(({ location, origin }) => [location, origin]));

    return listNamedReferences(tree).map((reference): ReferenceCheck => {
      const location = reference.location ?? 0;
      const [ours, theirs] = [resolved.get(location), read.get(location)];

      if (theirs === undefined) {
        return { kind: "undescribed" };
      }

      if (ours === undefined) {
        return { kind: "unresolved" };
      }

      if (isSameOrigin(ours, theirs)) {
        return { kind: "matched" };
      }

      return {
        kind: "mismatched",
        message: `${statement.id}: ${formatReference(reference)} at ${location} resolves to ${this.formatOriginName(ours)}, Postgres reads ${this.formatOriginName(theirs)}`,
      };
    });
  }

  private formatOriginName(origin: ColumnOrigin): string {
    if (origin.table === 0) {
      return "a computed value";
    }

    const relation = this.snapshot.relations.get(origin.table);

    const name =
      relation === undefined ? `relation ${origin.table}` : `${relation.schema}.${relation.name}`;

    return origin.column === 0 ? `the whole row of ${name}` : `${name} column ${origin.column}`;
  }
}

function parseStatement(sql: string): ParseResult | null {
  try {
    return parseSync(sql);
  } catch {
    return null;
  }
}

function isSameOrigin(ours: ColumnOrigin, theirs: ColumnOrigin): boolean {
  return ours.table === theirs.table && (ours.column === 0 || ours.column === theirs.column);
}

function listNamedReferences(value: unknown): ColumnRef[] {
  if (typeof value !== "object" || value === null) {
    return [];
  }

  return Object.entries(value).flatMap(([key, child]) => {
    const found = key === "ColumnRef" && !hasStar(child) ? [child as ColumnRef] : [];
    return [...found, ...listNamedReferences(child)];
  });
}

function hasStar({ fields }: ColumnRef): boolean {
  return (fields ?? []).some((field) => "A_Star" in field);
}

function formatReference({ fields }: ColumnRef): string {
  return (fields ?? []).flatMap((field) => ("String" in field ? field.String.sval : [])).join(".");
}
