import {
  type CatalogSnapshot,
  type ColumnOrigin,
  type ColumnResolution,
  listColumnResolutions,
} from "@ts-safeql/engine";
import {
  type ColumnRef,
  type DeleteStmt,
  type InsertStmt,
  type Node,
  type ParseResult,
  type RangeVar,
  type ScanToken,
  type SelectStmt,
  type SubLink,
  type UpdateStmt,
  loadModule,
  parseSync,
  scanSync,
} from "libpg-query";
import type { Sql } from "./db.ts";
import { quoteIdentifier } from "./sql-text.ts";

export interface ReferenceReport {
  readonly checked: number;
  readonly undescribed: number;
  readonly mismatches: readonly string[];
}

interface ReferenceStatement {
  readonly id: string;
  readonly sql: string;
}

type ReferenceCheck =
  | { readonly kind: "matched" }
  | { readonly kind: "mismatched"; readonly message: string }
  | { readonly kind: "undescribed" };

export class ReferenceOriginReader {
  private readonly sql: Sql;
  private readonly snapshot: CatalogSnapshot;

  constructor(sql: Sql, snapshot: CatalogSnapshot) {
    this.sql = sql;
    this.snapshot = snapshot;
  }

  async checkReferences(statements: readonly ReferenceStatement[]): Promise<ReferenceReport> {
    await loadModule();
    const checks: ReferenceCheck[] = [];

    for (const statement of statements) {
      checks.push(...(await this.checkStatementReferences(statement)));
    }

    const undescribed = checks.filter((check) => check.kind === "undescribed").length;

    return {
      checked: checks.length - undescribed,
      undescribed,
      mismatches: checks.flatMap((check) => (check.kind === "mismatched" ? [check.message] : [])),
    };
  }

  private async checkStatementReferences(statement: ReferenceStatement): Promise<ReferenceCheck[]> {
    let tree: ParseResult;

    try {
      tree = parseSync(statement.sql);
    } catch {
      return [];
    }

    const plan = new ReferencePlanBuilder().build(tree);

    const builder = new ReferenceQueryBuilder(
      statement.sql,
      await this.resolveQualifiedTargets(plan.targets),
    );

    const checks = listColumnResolutions(tree, this.snapshot).map(
      async (resolution): Promise<ReferenceCheck> => {
        const reference = plan.references.get(resolution.location);
        const query = reference === undefined ? undefined : builder.buildQuery(reference);
        const check = await this.checkResolution(query, resolution);

        if (check.kind !== "mismatched") {
          return check;
        }

        return {
          kind: "mismatched",
          message: `${statement.id}: ${reference?.text} at ${resolution.location} ${check.message}`,
        };
      },
    );

    return Promise.all(checks);
  }

  private async checkResolution(
    query: string | undefined,
    resolution: ColumnResolution,
  ): Promise<ReferenceCheck> {
    const described = query === undefined ? null : await this.describeOrigin(query);

    if (described === null) {
      return { kind: "undescribed" };
    }

    const same =
      described.table === resolution.origin.table && described.column === resolution.origin.column;

    if (same) {
      return { kind: "matched" };
    }

    return {
      kind: "mismatched",
      message: `resolves to ${this.formatOriginName(resolution.origin)}, Postgres reads ${this.formatOriginName(described)}`,
    };
  }

  private async describeOrigin(query: string): Promise<ColumnOrigin | null> {
    try {
      const [column] = (await this.sql.unsafe(query).describe()).columns;
      return column === undefined ? null : { table: column.table, column: column.number };
    } catch {
      return null;
    }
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

  private async resolveQualifiedTargets(
    targets: readonly RangeVar[],
  ): Promise<Map<RangeVar, string>> {
    const named = await Promise.all(
      targets.map(async (target) => {
        const relname = target.relname ?? "";
        const schema = target.schemaname;

        const written =
          schema === undefined
            ? quoteIdentifier(relname)
            : `${quoteIdentifier(schema)}.${quoteIdentifier(relname)}`;

        const [row] = await this.sql.unsafe<{ name: string | null }[]>(
          "select format('%I.%I', n.nspname, c.relname) as name from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.oid = to_regclass($1)",
          [written],
        );

        const refname = target.alias?.aliasname ?? relname;

        return row?.name === null || row === undefined
          ? []
          : [[target, `${row.name} AS ${quoteIdentifier(refname)}`] as const];
      }),
    );

    return new Map(named.flat());
  }
}

type Query =
  | { readonly kind: "select" | "setop"; readonly body: SelectStmt }
  | { readonly kind: "insert"; readonly body: InsertStmt }
  | { readonly kind: "update"; readonly body: UpdateStmt }
  | { readonly kind: "delete"; readonly body: DeleteStmt };

type Relation = "top" | "sublink" | "lateral" | "derived" | "arm" | "source" | number;

interface Frame {
  readonly query: Query;
  readonly relation: Relation;
}

interface Reference {
  readonly chain: readonly Frame[];
  readonly text: string;
}

interface Plan {
  readonly references: Map<number, Reference>;
  readonly targets: RangeVar[];
}

interface Placement {
  readonly chain: readonly Frame[];
  readonly relation: Relation;
}

class ReferencePlanBuilder {
  private readonly references = new Map<number, Reference>();
  private readonly targets: RangeVar[] = [];

  build(tree: ParseResult): Plan {
    const [statement] = tree.stmts ?? [];
    this.walkStatement(statement?.stmt, { chain: [], relation: "top" });
    return { references: this.references, targets: this.targets };
  }

  private walkStatement(node: Node | undefined, placement: Placement): void {
    const query = node === undefined ? undefined : toQuery(node);

    if (query !== undefined) {
      this.walkLevel(query, placement);
    }
  }

  private walkLevel(query: Query, { chain, relation }: Placement): void {
    const setop = query.kind === "select" && (query.body.op ?? "SETOP_NONE") !== "SETOP_NONE";
    const level: Query = setop ? { kind: "setop", body: query.body } : query;
    const inner = [...chain, { query: level, relation }];

    (query.body.withClause?.ctes ?? []).forEach((cte, index) => {
      const node = "CommonTableExpr" in cte ? cte.CommonTableExpr.ctequery : undefined;
      return this.walkStatement(node, { chain: inner, relation: index });
    });

    if (level.kind !== "setop") {
      return this.collectLevelBody(level, inner);
    }

    for (const arm of [level.body.larg, level.body.rarg]) {
      if (arm !== undefined) {
        this.walkLevel({ kind: "select", body: arm }, { chain: inner, relation: "arm" });
      }
    }
  }

  private collectLevelBody(query: Query, chain: readonly Frame[]): void {
    const target = findTargetRelation(query);

    if (target !== undefined) {
      this.targets.push(target);
    }

    this.walkFrom(listFromItems(query), chain);

    if (query.kind === "insert") {
      this.walkStatement(query.body.selectStmt, { chain, relation: "source" });
    }

    this.walkClauses(listResolvedClauses(query), chain);
  }

  private walkFrom(items: readonly Node[], chain: readonly Frame[]): void {
    for (const item of items) {
      if ("JoinExpr" in item) {
        const { larg, rarg } = item.JoinExpr;

        this.walkFrom(
          [larg, rarg].filter((arm) => arm !== undefined),
          chain,
        );
      }

      if ("RangeSubselect" in item) {
        const { subquery, lateral } = item.RangeSubselect;
        const relation = lateral === true ? "lateral" : "derived";
        this.walkStatement(subquery, { chain, relation });
      }
    }
  }

  private walkClauses(node: unknown, chain: readonly Frame[]): void {
    if (Array.isArray(node)) {
      return node.forEach((item) => this.walkClauses(item, chain));
    }

    if (typeof node !== "object" || node === null) {
      return;
    }

    for (const [key, value] of Object.entries(node)) {
      switch (key) {
        case "ColumnRef":
          this.addReference(value, chain);
          this.walkClauses(value, chain);
          break;
        case "SubLink":
          this.walkSubLink(value, chain);
          break;
        default:
          this.walkClauses(value, chain);
      }
    }
  }

  private addReference(columnRef: ColumnRef, chain: readonly Frame[]): void {
    const fields = (columnRef.fields ?? []).map((field) => {
      return "String" in field ? field.String.sval : undefined;
    });

    if (fields.every((field) => field !== undefined)) {
      const text = fields.map((field) => quoteIdentifier(field)).join(".");
      this.references.set(columnRef.location ?? 0, { chain, text });
    }
  }

  private walkSubLink(subLink: SubLink, chain: readonly Frame[]): void {
    this.walkStatement(subLink.subselect, { chain, relation: "sublink" });
    this.walkClauses(subLink.testexpr, chain);
  }
}

const COLUMN = "safeql_column";
const WRAPPED = "safeql_wrapped";

type BuildParentQueryOptions = { text: string; relation: Relation; parent: Frame };

interface Token {
  readonly word: string | null;
  readonly start: number;
}

class ReferenceQueryBuilder {
  private readonly bytes: Buffer;
  private readonly tokens: readonly Token[];
  private readonly sql: string;
  private readonly targets: ReadonlyMap<RangeVar, string>;

  constructor(sql: string, targets: ReadonlyMap<RangeVar, string>) {
    this.sql = sql;
    this.targets = targets;
    this.bytes = Buffer.from(sql);

    this.tokens = scanSync(sql).tokens.map((token) => ({
      word: isWord(token) ? token.text.toLowerCase() : null,
      start: this.toCharIndex(token.start),
    }));
  }

  private toCharIndex(location: number | undefined): number {
    return this.bytes.subarray(0, location ?? 0).toString().length;
  }

  private buildWithText(frame: Frame, visible?: number): string | undefined {
    const clause = frame.query.body.withClause;
    const recursive = clause?.recursive === true;
    const all = clause?.ctes ?? [];
    const ctes = visible === undefined || recursive ? all : all.slice(0, visible);

    const texts = ctes.map((cte) => {
      return this.findWithQueryText(
        this.toCharIndex("CommonTableExpr" in cte ? cte.CommonTableExpr.location : undefined),
      );
    });

    if (texts.some((text) => text === undefined)) {
      return undefined;
    }

    return texts.length === 0 ? "" : `WITH ${recursive ? "RECURSIVE " : ""}${texts.join(", ")} `;
  }

  private findFromClause({ query }: Frame): string | undefined {
    const anchor = findFromAnchor(query);

    if (anchor === undefined) {
      return undefined;
    }

    return this.findClauseAfter(
      this.toCharIndex(anchor),
      query.kind === "delete" ? "using" : "from",
    );
  }

  private buildFromText(frame: Frame): string | null | undefined {
    const { query } = frame;

    if (query.kind === "setop") {
      return null;
    }

    const items = listFromItems(query);
    const relation = findTargetRelation(query);
    const target = relation === undefined ? undefined : this.targets.get(relation);

    if (query.kind !== "select" && target === undefined) {
      return undefined;
    }

    if (items.length === 0) {
      return target ?? null;
    }

    const clause = this.findFromClause(frame);

    return clause === undefined
      ? undefined
      : [target, clause].filter((text) => text !== undefined).join(", ");
  }

  private buildParentQuery({
    text,
    relation,
    parent,
  }: BuildParentQueryOptions): string | undefined {
    const items = canSeeParentFrom(relation) ? this.buildFromText(parent) : null;

    const parentWith = this.buildWithText(
      parent,
      typeof relation === "number" ? relation : undefined,
    );

    if (items === undefined || parentWith === undefined) {
      return undefined;
    }

    const left = items === null ? "" : `${items}, `;
    return `${parentWith}SELECT ${WRAPPED}.${COLUMN} FROM ${left}LATERAL (${text}) AS ${WRAPPED}`;
  }

  buildQuery(reference: Reference): string | undefined {
    const innermost = reference.chain.at(-1);

    if (innermost === undefined) {
      return undefined;
    }

    const [withText, from] = [this.buildWithText(innermost), this.buildFromText(innermost)];

    if (withText === undefined || from === undefined) {
      return undefined;
    }

    let text = `${withText}SELECT ${reference.text} AS ${COLUMN}${from === null ? "" : ` FROM ${from}`}`;

    for (let index = reference.chain.length - 1; index > 0; index--) {
      const { relation } = reference.chain[index];
      const wrapped = this.buildParentQuery({ text, relation, parent: reference.chain[index - 1] });

      if (wrapped === undefined) {
        return undefined;
      }

      text = wrapped;
    }

    return text;
  }

  private findWithQueryText(start: number): string | undefined {
    const as = this.findStop(start, (token) => token.word === "as");
    const open = this.findStop(as + 2, (token) => this.sql[token.start] === "(");
    const close = this.findStop(open + 1, () => false);

    if (this.sql[open] !== "(" || this.sql[close] !== ")") {
      return undefined;
    }

    return this.sql.slice(start, close + 1);
  }

  private findClauseAfter(from: number, keyword: string): string | undefined {
    const at = this.findStop(from, (token, previous) => {
      return token.word === keyword && previous?.word !== "distinct";
    });

    if (this.sql.slice(at, at + keyword.length).toLowerCase() !== keyword) {
      return undefined;
    }

    const start = at + keyword.length;
    const end = this.findStop(start, (token) => CLAUSE_ENDS.has(token.word ?? ""));
    return this.sql.slice(start, end).trim();
  }

  private findStop(from: number, stops: (token: Token, previous?: Token) => boolean): number {
    let depth = 0;
    let previous: Token | undefined;

    for (const token of this.tokens.filter((candidate) => candidate.start >= from)) {
      const text = this.sql[token.start];

      if (depth === 0 && (isLevelEnd(text) || stops(token, previous))) {
        return token.start;
      }

      depth += text === "(" ? 1 : text === ")" ? -1 : 0;
      previous = token;
    }

    return this.sql.length;
  }
}

function canSeeParentFrom(relation: Relation): boolean {
  switch (relation) {
    case "sublink":
    case "lateral":
      return true;
    default:
      return false;
  }
}

function toQuery(node: Node): Query | undefined {
  if ("SelectStmt" in node) {
    return { kind: "select", body: node.SelectStmt };
  }

  if ("UpdateStmt" in node) {
    return { kind: "update", body: node.UpdateStmt };
  }

  if ("DeleteStmt" in node) {
    return { kind: "delete", body: node.DeleteStmt };
  }

  if ("InsertStmt" in node) {
    return { kind: "insert", body: node.InsertStmt };
  }

  return undefined;
}

function findTargetRelation(query: Query): RangeVar | undefined {
  switch (query.kind) {
    case "select":
    case "setop":
      return undefined;
    case "insert":
    case "update":
    case "delete":
      return query.body.relation;
  }
}

function listFromItems(query: Query): readonly Node[] {
  switch (query.kind) {
    case "delete":
      return query.body.usingClause ?? [];
    case "insert":
      return [];
    case "select":
    case "setop":
    case "update":
      return query.body.fromClause ?? [];
  }
}

function findFromAnchor(query: Query): number | undefined {
  switch (query.kind) {
    case "delete":
      return query.body.relation?.location;
    case "insert":
      return undefined;
    case "select":
    case "setop":
    case "update": {
      const [first] = query.body.targetList ?? [];
      return first !== undefined && "ResTarget" in first ? first.ResTarget.location : undefined;
    }
  }
}

function listResolvedClauses(query: Query): readonly unknown[] {
  switch (query.kind) {
    case "select":
    case "setop":
      return [query.body.targetList, query.body.whereClause, query.body.havingClause];
    case "insert":
      return [query.body.returningClause];
    case "update":
      return [query.body.targetList, query.body.returningClause, query.body.whereClause];
    case "delete":
      return [query.body.returningClause, query.body.whereClause];
  }
}

const CLAUSE_ENDS = new Set([
  "where",
  "group",
  "having",
  "window",
  "order",
  "limit",
  "offset",
  "fetch",
  "for",
  "union",
  "intersect",
  "except",
  "returning",
]);

function isWord(token: ScanToken): boolean {
  return /^[A-Za-z_]/.test(token.text) && (token.tokenName === "IDENT" || token.keywordKind !== 0);
}

function isLevelEnd(text: string): boolean {
  switch (text) {
    case ")":
    case ";":
      return true;
    default:
      return false;
  }
}
