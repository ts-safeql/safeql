import type {
  FuncCall,
  InferClause,
  InsertStmt,
  MergeWhenClause,
  Node,
  OnConflictClause,
  ParseResult,
  RangeVar,
  ResTarget,
  SelectStmt,
} from "@pgsql/types";
import {
  type CatalogRelation,
  type CatalogRelationColumn,
  type CatalogSnapshotAccessor,
  type CatalogKeyIndex,
} from "./catalog";
import { ast, type Query } from "./ast";
import { findConstructorName, findJsonNullCastName } from "./json-paths";
import type { Parser } from "./engine";
import { PredicateMatcher } from "./predicates";
import { InsertStatementAccessor } from "./writes";
import type { Column } from "../render/render";

interface StatementDiagnosticBuilderOptions {
  readonly catalog: CatalogSnapshotAccessor;
  readonly parser: Parser;
  readonly sql: string;
  readonly tree: ParseResult;
}

interface CanInferIndexOptions {
  readonly index: CatalogKeyIndex;
  readonly relation: CatalogRelation;
  readonly infer: InferClause | undefined;
}

export type DiagnosticCode =
  | "postgres-error"
  | "duplicate-columns"
  | "json-object-odd-arguments"
  | "on-conflict-no-unique-index"
  | "internal";

export interface Diagnostic {
  readonly code: DiagnosticCode;
  readonly message: string;
  readonly position: number | null;
  readonly hint: string | null;
}

export class StatementDiagnosticBuilder {
  private readonly catalog: CatalogSnapshotAccessor;
  private readonly parser: Parser;
  private readonly sql: string;
  private readonly tree: ParseResult;

  constructor({ catalog, parser, sql, tree }: StatementDiagnosticBuilderOptions) {
    this.catalog = catalog;
    this.parser = parser;
    this.sql = sql;
    this.tree = tree;
  }

  listDiagnostics(columns: readonly Column[] | null): readonly Diagnostic[] {
    const located = [
      ...this.checkMissingRequiredColumns(),
      ...this.checkJsonObjectOddArguments(),
      ...this.checkOnConflictTargets(),
      ...this.checkJsonNullCasts(),
    ];

    return [
      ...located.map((diagnostic) => this.toCharacterPosition(diagnostic)),
      ...(columns === null ? [] : this.checkDuplicateColumns(columns)),
    ];
  }

  private toCharacterPosition(diagnostic: Diagnostic): Diagnostic {
    const { position } = diagnostic;

    return position === null
      ? diagnostic
      : { ...diagnostic, position: countCharacters(this.sql, position - 1) + 1 };
  }

  private checkJsonNullCasts(): Diagnostic[] {
    const { snapshot } = this.catalog;

    if (snapshot.serverVersion >= 180000) {
      return [];
    }

    const [, body] = ast.getFirstStatement(this.tree);

    return listResultExpressions(body).flatMap((expression) => {
      const name = findJsonNullCastName(snapshot, expression);
      const location = ast.unwrap(expression, "TypeCast")?.location;

      if (name === null) {
        return [];
      }

      return [
        {
          code: "postgres-error",
          message: `cannot cast jsonb null to type ${name}`,
          position: toOneBased(location),
          hint: "PostgreSQL prepares this statement but refuses every execution (22023).",
        },
      ];
    });
  }

  private checkMissingRequiredColumns(): Diagnostic[] {
    const inserts = listInserts(this.tree).flatMap((insert) => {
      return this.listMissingRequiredColumns(insert);
    });

    const missing = [...new Set(inserts)];

    if (missing.length === 0) {
      return [];
    }

    const [first] = this.tree.stmts ?? [];
    const location = first?.stmt_location;
    const message = formatMissingColumnsMessage(missing);
    return [{ code: "postgres-error", message, position: toOneBased(location), hint: null }];
  }

  private listMissingRequiredColumns(insert: InsertStmt): readonly CatalogRelationColumn[] {
    const relation = this.findInsertTarget(insert);

    if (relation === null) {
      return [];
    }

    const targets = listTargetNames(relation, insert);

    const defaulted = new Set(
      this.listDefaultedColumns(targets, new InsertStatementAccessor(insert)),
    );

    return relation.columns.filter((column) => {
      return (
        (defaulted.has(column.name) || !targets.includes(column.name)) &&
        this.isRequired(relation, column)
      );
    });
  }

  private findInsertTarget(insert: InsertStmt): CatalogRelation | null {
    const relation = this.catalog.findRangeRelation(insert.relation);
    const insertable = relation !== null && INSERTABLE_KINDS.has(relation.kind);
    return insertable && !relation.insteadOf.includes("insert") ? relation : null;
  }

  private resolveCompositeWidth(row: Node | undefined): number | null {
    const fields = ast.unwrap(row, "RowExpr")?.args;

    if (fields !== undefined) {
      return this.resolveRowWidth(fields);
    }

    const cast = ast.unwrap(row, "TypeCast");

    if (cast === undefined) {
      return null;
    }

    const type = this.catalog.findNamedType(ast.listNames(cast.typeName?.names));

    const relation =
      type === undefined ? undefined : this.catalog.snapshot.relations.get(type.relation);

    if (relation === undefined) {
      return this.resolveCompositeWidth(cast.arg);
    }

    return relation.columns.length;
  }

  private resolveExpandedWidth(item: Node | undefined): number | null {
    const { arg, indirection: steps = [] } = ast.unwrap(item, "A_Indirection") ?? {};

    if (ast.isStar(steps.at(-1))) {
      return steps.length === 1 ? this.resolveCompositeWidth(arg) : null;
    }

    return ast.hasStar(ast.unwrap(item, "ColumnRef")) ? null : 1;
  }

  private resolveRowWidth(items: readonly (Node | undefined)[]): number | null {
    const widths = items.map((item) => this.resolveExpandedWidth(item));

    if (!widths.every((width) => width !== null)) {
      return null;
    }

    return widths.reduce((sum, width) => sum + width, 0);
  }

  private resolveSelectWidth(body: SelectStmt | undefined): number | null {
    if (ast.isSetOperation(body)) {
      return this.resolveSelectWidth(body?.larg);
    }

    const [firstRow] = body?.valuesLists ?? [];
    const targets = body?.targetList ?? [];

    return this.resolveRowWidth(
      ast.unwrap(firstRow, "List")?.items ??
        targets.map((target) => ast.unwrap(target, "ResTarget")?.val),
    );
  }

  private listRowDefaults(targets: readonly string[], items: readonly Node[]): string[] {
    const defaults: string[] = [];
    let position = 0;

    for (const item of items) {
      if (ast.unwrap(item, "SetToDefault") !== undefined) {
        defaults.push(targets[position]);
        position += 1;
        continue;
      }

      const width = this.resolveExpandedWidth(item);

      if (width === null) {
        return defaults;
      }

      position += width;
    }

    return [...defaults, ...targets.slice(position)];
  }

  private listDefaultedColumns(
    targets: readonly string[],
    { select, valuesRows }: InsertStatementAccessor,
  ): readonly string[] {
    if (select === undefined) {
      return targets;
    }

    if (select.valuesLists === undefined) {
      const width = this.resolveSelectWidth(select);
      return width === null ? [] : targets.slice(width);
    }

    return valuesRows.flatMap((items) => this.listRowDefaults(targets, items));
  }

  private isRequired(relation: CatalogRelation, column: CatalogRelationColumn): boolean {
    const domains = this.catalog.listDomainChain(column.typeOid);
    const generated = column.identity !== "" || column.generated !== "";

    const domainDefault =
      column.default === "none" && domains.some((domain) => domain.domainHasDefault);

    if (column.default === "expression" || generated || domainDefault) {
      return false;
    }

    const tableRequires = isConstrained(column.notNull) && !relation.beforeInsertRowTrigger;
    return tableRequires || domains.some((domain) => domain.domainNotNull);
  }

  private checkOnConflictTargets(): readonly Diagnostic[] {
    return ast.collectNodes(this.tree, "InsertStmt").flatMap((insert) => {
      return this.checkOnConflictTarget(insert);
    });
  }

  private checkOnConflictTarget(insert: InsertStmt): Diagnostic[] {
    const clause = insert.onConflictClause;
    const infer = clause?.infer;
    const relation = this.findInsertTarget(insert);
    const constraint = infer?.conname;

    if (clause !== undefined && infer === undefined) {
      return checkRefusedArbiters(clause, relation?.keyIndexes ?? []);
    }

    const named = relation?.keyIndexes.filter((index) => index.name === constraint) ?? [];

    if (typeof constraint === "string") {
      return checkRefusedArbiters(clause, named);
    }

    const names = (infer?.indexElems ?? []).map(findPlainColumnName);

    if (names.length === 0 || relation === null || !names.every((name) => name !== null)) {
      return [];
    }

    const key = findColumnNumbers(relation, names);

    if (key === null) {
      return [];
    }

    const candidates = relation.keyIndexes.filter((index) => hasInferableKey(index, key));

    const usable = candidates.filter((index) => {
      return index.kind === "unique" && this.canInferIndex({ index, relation, infer });
    });

    return checkInferredArbiters({ insert, names, candidates, usable });
  }

  private canInferIndex({ index, relation, infer }: CanInferIndexOptions): boolean {
    const condition = infer?.whereClause;

    if (index.predicate === null || condition === undefined) {
      return index.predicate === null;
    }

    const parsed = this.parser.parse(`SELECT 1 WHERE ${index.predicate}`);
    const [, statement] = parsed.ok ? ast.getFirstStatement(parsed.tree) : [];
    const matcher = new PredicateMatcher({ catalog: this.catalog, relation });
    return matcher.canProve({ predicate: statement?.whereClause, condition });
  }

  private checkDuplicateColumns(columns: readonly Column[]): Diagnostic[] {
    const duplicates = columns.filter(
      (column) => columns.filter((other) => other.name === column.name).length > 1,
    );

    if (duplicates.length === 0) {
      return [];
    }

    const names = duplicates.map((column) => this.formatSourceName(column)).join(", ");

    return buildDiagnostic(
      "duplicate-columns",
      this.findFirstPosition(columns, duplicates),
      `Duplicate columns: ${names}`,
    );
  }

  private findFirstPosition(columns: readonly Column[], duplicates: readonly Column[]): number {
    const targets = this.listResultTargets();
    const isPlain = targets.map(({ val }) => this.resolveExpandedWidth(val) === 1);
    const firstStar = isPlain.indexOf(false);
    const lastStar = isPlain.lastIndexOf(false);

    for (const [index, column] of columns.entries()) {
      const fromEnd = targets.length - columns.length + index;
      const written = index < firstStar ? index : fromEnd;

      if (duplicates.includes(column) && (index < firstStar || fromEnd > lastStar)) {
        return this.findNamePosition(targets.slice(written), column.name);
      }
    }

    const start = this.getCharacterOffset(targets.at(0));
    const keywords = [...this.sql.slice(0, start).matchAll(/\b(?:select|returning)\b/gi)];
    return (keywords.at(-1)?.index ?? 0) + 1;
  }

  private listResultTargets(): ResTarget[] {
    let [, body] = ast.getFirstStatement(this.tree);

    while (ast.isSetOperation(body) && body.larg !== undefined) {
      body = body.larg;
    }

    return (ast.getTargetList(body) ?? []).map((node) => ast.unwrap(node, "ResTarget") ?? {});
  }

  private findNamePosition([target, next]: readonly ResTarget[], name: string): number {
    const start = this.getCharacterOffset(target);

    if (next === undefined) {
      return start + 1;
    }

    const written = this.sql.slice(start, this.getCharacterOffset(next));
    const expression = written.slice(0, written.lastIndexOf(","));
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const matches = [...expression.matchAll(new RegExp(`\\b${escaped}\\b`, "gi"))];
    return start + (matches.at(-1)?.index ?? 0) + 1;
  }

  private getCharacterOffset(target: ResTarget | undefined): number {
    return countCharacters(this.sql, target?.location ?? 0);
  }

  private formatSourceName(column: Column): string {
    const stored = this.catalog.findStoredColumn(column.origin);

    if (stored === null) {
      return column.name;
    }

    const qualified = `${stored.relation.name}.${stored.column.name}`;
    return stored.column.name === column.name ? qualified : `${qualified} (alias: ${column.name})`;
  }

  private findOddJsonObjectBuilder(call: FuncCall): string | null {
    const name = findConstructorName({ catalog: this.catalog, call });
    const odd = (call.args ?? []).length % 2 === 1;
    const located = typeof call.location === "number";
    return name !== null && JSON_OBJECT_BUILDERS.has(name) && odd && located ? name : null;
  }

  private checkJsonObjectOddArguments(): Diagnostic[] {
    const call = ast.collectNodes(this.tree, "FuncCall").find((node) => {
      return this.findOddJsonObjectBuilder(node);
    });

    if (call === undefined) {
      return [];
    }

    return buildDiagnostic(
      "json-object-odd-arguments",
      Number(call.location) + 1,
      "argument list must have even number of elements",
      `Hint: The arguments of ${this.findOddJsonObjectBuilder(call)}() must consist of alternating keys and values.`,
    );
  }
}

export interface DatabaseError {
  readonly code: string | null;
  readonly message: string;
  readonly position: number | null;
  readonly hint: string | null;
}

export function buildPostgresError(error: DatabaseError): Diagnostic {
  const { message, position, hint } = error;
  return { code: "postgres-error", message, position, hint };
}

export function buildInternalError(message: string): Diagnostic {
  return { code: "internal", message, position: null, hint: null };
}

const INSERTABLE_KINDS: ReadonlySet<CatalogRelation["kind"]> = new Set(["table", "partitioned"]);

function listTargetNames(relation: CatalogRelation, insert: InsertStmt): string[] {
  const listed = insert.cols;

  if (listed === undefined) {
    return relation.columns.map((column) => column.name);
  }

  return listed.flatMap((target) => {
    const name = ast.unwrap(target, "ResTarget")?.name;
    return typeof name === "string" ? [name] : [];
  });
}

export function isConstrained(notNull: CatalogRelationColumn["notNull"]): boolean {
  switch (notNull) {
    case "enforced":
    case "not-valid":
      return true;
    case "checked":
    case "none":
      return false;
  }
}

function toOneBased(location: number | undefined): number {
  return (typeof location === "number" ? location : 0) + 1;
}

function buildMergeInsert(relation: RangeVar | undefined, clause: MergeWhenClause): InsertStmt {
  const { values } = clause;

  const rows =
    values === undefined
      ? undefined
      : { SelectStmt: { valuesLists: [{ List: { items: values } }] } };

  return { relation, cols: clause.targetList, selectStmt: rows };
}

function listInserts(tree: ParseResult): readonly InsertStmt[] {
  const [kind, body] = ast.getFirstStatement(tree);

  const merges = [body, ...ast.collectNodes(body.withClause, "MergeStmt")];
  const nested = ast.collectNodes(body.withClause, "InsertStmt");
  return [...(kind === "insert" ? [body] : []), ...nested, ...merges.flatMap(listMergeInserts)];
}

function listMergeInserts({ relation, mergeWhenClauses }: Query): readonly InsertStmt[] {
  return ast
    .collectNodes(mergeWhenClauses, "MergeWhenClause")
    .filter((clause) => clause.commandType === "CMD_INSERT")
    .map((clause) => buildMergeInsert(relation, clause));
}

function formatMissingColumnsMessage(missing: readonly CatalogRelationColumn[]): string {
  const names = missing.map((column) => `"${column.name}"`).join(", ");

  if (missing.length === 1) {
    return `null value in column ${names} violates not-null constraint\nHint: Column ${names} is not nullable and has no default value.`;
  }

  return `null value in columns ${names} violates not-null constraint\nHint: Columns ${names} are not nullable and have no default value.`;
}

function findPlainColumnName(element: Node): string | null {
  const index = ast.unwrap(element, "IndexElem");
  const name = index?.name;

  const decorated = [index?.expr, index?.collation, index?.opclass].some(
    (part) => part !== undefined,
  );

  return !decorated && typeof name === "string" ? name : null;
}

function findColumnNumbers(
  relation: CatalogRelation,
  names: readonly string[],
): Set<number> | null {
  const numbers = names.map(
    (name) => relation.columns.find((column) => column.name === name)?.number,
  );

  return numbers.every((number) => number !== undefined) ? new Set(numbers) : null;
}

function hasInferableKey(index: CatalogKeyIndex, key: ReadonlySet<number>): boolean {
  const indexKey = new Set(index.keyColumns);
  const exact = indexKey.size === key.size && [...key].every((number) => indexKey.has(number));
  return exact && index.kind !== "exclusion";
}

function formatWrittenName(insert: InsertStmt): string {
  const range = insert.relation;
  const schema = range?.schemaname;
  const name = String(range?.relname);
  return typeof schema === "string" ? `${schema}.${name}` : name;
}

interface FormatNoArbiterMessageOptions {
  readonly insert: InsertStmt;
  readonly target: string;
  readonly candidate: CatalogKeyIndex | undefined;
}

function formatNoArbiterMessage({
  insert,
  target,
  candidate,
}: FormatNoArbiterMessageOptions): string {
  const table = `"${formatWrittenName(insert)}"`;

  if (candidate === undefined) {
    return `ON CONFLICT ${target} matches no unique index or constraint of ${table}: none has exactly ${target} as its key.`;
  }

  if (candidate.kind === "temporal") {
    const key = candidate.primary ? "primary key" : "unique constraint";
    return `ON CONFLICT ${target} matches no unique index or constraint of ${table}: its ${key} on ${target} uses WITHOUT OVERLAPS, and ON CONFLICT cannot infer a temporal key.`;
  }

  return `ON CONFLICT ${target} cannot use the partial unique index on ${target} of ${table} without its predicate: write ON CONFLICT ${target} WHERE ${candidate.predicate}.`;
}

const ROW_ACTIONS: ReadonlyMap<string | undefined, string> = new Map([
  ["ONCONFLICT_UPDATE", "UPDATE"],
  ["ONCONFLICT_SELECT", "SELECT"],
]);

function findArbiterRefusal(action: string | undefined, arbiters: readonly CatalogKeyIndex[]) {
  const verb = ROW_ACTIONS.get(action);

  if (verb !== undefined && arbiters.some((index) => index.kind !== "unique")) {
    return [`ON CONFLICT DO ${verb} not supported with exclusion constraints`, "42809"];
  }

  if (!arbiters.some((index) => index.deferrable)) {
    return null;
  }

  return [
    "ON CONFLICT does not support deferrable unique constraints/exclusion constraints as arbiters",
    "55000",
  ];
}

function checkRefusedArbiters(
  clause: OnConflictClause | undefined,
  arbiters: readonly CatalogKeyIndex[],
): Diagnostic[] {
  const refusal = findArbiterRefusal(clause?.action, arbiters);

  if (refusal === null) {
    return [];
  }

  const [message, state] = refusal;
  const position = toOneBased(clause?.infer?.location ?? clause?.location);
  const hint = `PostgreSQL prepares this statement but refuses it once a row is inserted (${state}).`;
  return [{ code: "postgres-error", message, position, hint }];
}

function listResultExpressions(query: Query): readonly (Node | undefined)[] {
  const arms = [query.larg, query.rarg].filter((arm) => arm !== undefined);
  const targets = ast.getTargetList(query) ?? [];

  return [
    ...targets.map((target) => ast.unwrap(target, "ResTarget")?.val),
    ...arms.flatMap(listResultExpressions),
  ];
}

interface CheckInferredArbitersOptions {
  readonly insert: InsertStmt;
  readonly names: readonly string[];
  readonly candidates: readonly CatalogKeyIndex[];
  readonly usable: readonly CatalogKeyIndex[];
}

function checkInferredArbiters({
  insert,
  names,
  candidates,
  usable,
}: CheckInferredArbitersOptions): Diagnostic[] {
  const clause = insert.onConflictClause;
  const [candidate] = candidates;

  if (usable.length > 0) {
    const certain = usable.filter((index) => index.predicate === null);
    return checkRefusedArbiters(clause, certain);
  }

  return [
    {
      code: "on-conflict-no-unique-index",
      message: formatNoArbiterMessage({ insert, target: `(${names.join(", ")})`, candidate }),
      position: toOneBased(clause?.infer?.location),
      hint: "PostgreSQL prepares this statement but refuses every execution (42P10).",
    },
  ];
}

export function countCharacters(sql: string, bytes: number): number {
  const encoded = new TextEncoder().encode(sql);
  return new TextDecoder().decode(encoded.subarray(0, bytes)).length;
}

function buildDiagnostic(code: DiagnosticCode, position: number, ...lines: string[]): Diagnostic[] {
  return [{ code, message: lines.join("\n"), position, hint: null }];
}

const JSON_OBJECT_BUILDERS: ReadonlySet<string> = new Set([
  "json_build_object",
  "jsonb_build_object",
]);
