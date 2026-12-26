import type { Node, TypeName } from "@pgsql/types";
import { ast } from "./ast";
import type { CatalogSnapshot, CatalogSnapshotAccessor, StoredColumn } from "./catalog";
import type { Parser } from "./engine";
import type { Oid } from "./types";

interface CheckConditionReaderOptions {
  readonly catalog: CatalogSnapshotAccessor;
  readonly parser: Parser;
}

export interface CheckedValue {
  readonly typeOid: Oid;
  readonly stored: StoredColumn | null;
}

export interface CheckCondition {
  readonly node: Node;
  readonly column: string;
}

export class CheckConditionReader {
  private readonly catalog: CatalogSnapshotAccessor;
  private readonly parser: Parser;

  constructor({ catalog, parser }: CheckConditionReaderOptions) {
    this.catalog = catalog;
    this.parser = parser;
  }

  listConditions({ typeOid, stored }: CheckedValue): readonly CheckCondition[] {
    const domains = this.catalog.listDomainChain(typeOid).map((domain) => domain.oid);

    return this.catalog.snapshot.checks.flatMap((check) => {
      const own = check.relation === stored?.relation.oid && check.column === stored.column.number;

      if (!own && !domains.includes(check.domain)) {
        return [];
      }

      const node = this.parseCondition(check.definition);
      return node === null ? [] : [{ node, column: own ? stored.column.name : DOMAIN_VALUE }];
    });
  }

  private parseCondition(definition: string): Node | null {
    const { snapshot } = this.catalog;
    const known = PARSED_CONDITIONS.get(snapshot) ?? new Map<string, Node | null>();
    PARSED_CONDITIONS.set(snapshot, known);

    if (!known.has(definition)) {
      const parsed = this.parser.parse(`SELECT 1 WHERE ${definition.replace(/^CHECK /, "")}`);
      const [, statement] = parsed.ok ? ast.getFirstStatement(parsed.tree) : [];
      known.set(definition, statement?.whereClause ?? null);
    }

    return known.get(definition) ?? null;
  }
}

const DOMAIN_VALUE = "value";
const PARSED_CONDITIONS = new WeakMap<CatalogSnapshot, Map<string, Node | null>>();

export function unwrapCast(
  node: Node | undefined,
  isKept: (typeName: TypeName | undefined) => boolean,
): Node | undefined {
  const cast = ast.unwrap(node, "TypeCast");

  if (cast === undefined) {
    return node;
  }

  return isKept(cast.typeName) ? unwrapCast(cast.arg, isKept) : undefined;
}

export function getColumnName(node: Node | undefined): string | null {
  const [name, ...rest] = ast.listNames(ast.unwrap(node, "ColumnRef")?.fields);
  return name === undefined || rest.length > 0 ? null : name;
}
