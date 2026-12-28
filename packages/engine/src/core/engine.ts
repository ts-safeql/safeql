import type { ParseResult } from "@pgsql/types";
import { toCatalogAccessor, type CatalogSnapshot, type CatalogSnapshotAccessor } from "./catalog";
import { UNPROVEN, buildNonnull } from "./rules";
import { CheckConditionReader } from "./check-conditions";
import { CheckedTypeResolver } from "./checks";
import {
  buildInternalError,
  buildPostgresError,
  StatementDiagnosticBuilder,
  type DatabaseError,
  type Diagnostic,
} from "./diagnostics";
import { ast } from "./ast";
import {
  hasNullingClause,
  listTargetExpressions,
  constantLiterals,
  expressionNullability,
} from "./expr";
import { DerivedNullabilityResolver } from "./derived";
import { buildDescribe } from "./describe";
import { JsonShapeBuilder } from "./json";
import { CheckedShapeResolver } from "./json-schema";
import { resolveJsonNullCast } from "./json-paths";
import { NullParameterChecker } from "./null-parameters";
import { ParameterValueChecker } from "./parameter-values";
import { scopeBuilder } from "./relations";
import { StringParameterResolver } from "./string-parameters";
import { isType, scopes } from "./scope";
import { CatalogBuiltinResolver } from "./builtins";
import type {
  DescribedColumn,
  EngineOptions,
  HostReplies,
  HostReply,
  HostRequest,
  Oid,
  QueryAnalysis,
  QueryUnit,
} from "./types";
import type { Column } from "../render/render";

export type ParseOutcome = Readonly<
  { ok: true; tree: ParseResult } | { ok: false; error: DatabaseError }
>;

export interface ParsedUnit {
  readonly unit: QueryUnit;
  readonly parsed: ParseOutcome;
  readonly describes: readonly HostRequest[];
}

export interface ResolveAnalysisParams {
  readonly parsedUnit: ParsedUnit;
  readonly snapshot: CatalogSnapshot;
  readonly replies: HostReplies;
  readonly options: EngineOptions;
}

export interface Engine {
  parseUnit(unit: QueryUnit): ParsedUnit;
  /** Lists what the analysis still depends on, given the replies so far. */
  listFollowUps(params: ResolveAnalysisParams): readonly HostRequest[];
  resolveAnalysis(params: ResolveAnalysisParams): QueryAnalysis;
}

export interface Parser {
  parse(sql: string): ParseOutcome;
}

interface Analysis {
  readonly params: QueryUnit["params"];
  readonly tree: ParseResult;
  readonly snapshot: CatalogSnapshot;
  readonly catalog: CatalogSnapshotAccessor;
  readonly options: EngineOptions;
  readonly builtins: CatalogBuiltinResolver;
  readonly parser: Parser;
  readonly unreadViews: Set<Oid>;
}

export function createEngine(parser: Parser): Engine {
  return {
    parseUnit(unit) {
      const parsed = parser.parse(unit.sql);
      const statements = unit.sent === undefined ? [unit] : [unit, unit.sent];
      return { unit, parsed, describes: statements.map(({ sql }) => buildDescribe(sql)) };
    },

    listFollowUps({ parsedUnit, snapshot, replies, options }) {
      const { unit, parsed } = parsedUnit;
      const catalog = toCatalogAccessor(snapshot);
      const strings = new StringParameterResolver({ catalog, unit, options });
      const { describe } = strings.resolveStatement(replies);
      const reply = replies.get(describe.id);

      if (!parsed.ok || reply?.kind !== "described") {
        return [describe];
      }

      const { tree } = parsed;
      return new ParameterValueChecker({ catalog, unit, tree, types: reply.params }).listRequests();
    },

    resolveAnalysis({ parsedUnit, snapshot, replies, options }) {
      const { unit, parsed } = parsedUnit;
      const { sent } = unit;
      const kind = parsed.ok ? readKind(parsed.tree) : "command";
      const catalog = toCatalogAccessor(snapshot);
      const strings = new StringParameterResolver({ catalog, unit, options });
      const statement = strings.resolveStatement(replies);
      const checked = readAnswer(parsed, replies.get(statement.describe.id));

      if (!checked.ok) {
        return buildFailed(kind, statement.toTypedPosition(checked.diagnostic));
      }

      const run =
        sent === undefined
          ? checked
          : readAnswer(parser.parse(sent.sql), replies.get(buildDescribe(sent.sql).id));

      if (!run.ok) {
        return buildFailed(kind, toCheckedPosition(unit, run.diagnostic));
      }

      const builtins = new CatalogBuiltinResolver({ catalog, params: run.params });
      const { params: facts, sql: runSql } = sent ?? unit;
      const { tree } = run;
      const unreadViews = new Set<Oid>();

      const analysis = {
        params: facts,
        tree,
        snapshot,
        catalog,
        options,
        builtins,
        parser,
        unreadViews,
      };

      const columns = run.columns === null ? null : resolveColumns(analysis, run.columns);

      const diagnostics = new StatementDiagnosticBuilder({
        catalog,
        parser,
        sql: unit.sql,
        tree: checked.tree,
      }).listDiagnostics(columns);

      const values = new ParameterValueChecker({
        catalog,
        unit,
        tree: checked.tree,
        types: checked.params,
      });

      const nulls = new NullParameterChecker({
        catalog,
        sql: runSql,
        tree,
        params: facts,
      })
        .listDiagnostics()
        .map((diagnostic) => toCheckedPosition(unit, diagnostic));

      return {
        kind,
        columns,
        params: checked.params.map((oid, index) => ({ index: index + 1, oid })),
        diagnostics: [...diagnostics, ...values.listDiagnostics(replies), ...nulls],
        calls: builtins.listResolvedCalls(tree),
        unreadViews: [...unreadViews],
      };
    },
  };
}

type Answer = Readonly<
  | {
      ok: true;
      tree: ParseResult;
      params: readonly Oid[];
      columns: readonly DescribedColumn[] | null;
    }
  | { ok: false; diagnostic: Diagnostic }
>;

function readAnswer(parsed: ParseOutcome, reply: HostReply | undefined): Answer {
  if (reply === undefined) {
    return { ok: false, diagnostic: buildInternalError("the main describe got no reply") };
  }

  if (reply.kind === "error") {
    return { ok: false, diagnostic: buildPostgresError(reply.error) };
  }

  if (!parsed.ok) {
    return { ok: false, diagnostic: buildPostgresError(parsed.error) };
  }

  return { ok: true, tree: parsed.tree, params: reply.params, columns: reply.columns };
}

function toCheckedPosition({ sourcemaps, sent }: QueryUnit, diagnostic: Diagnostic): Diagnostic {
  const { position } = diagnostic;
  const entries = sent?.sourcemaps ?? [];
  const passed = entries.filter(({ generated }) => position !== null && generated.start < position);
  const checked = sourcemaps[passed.length - 1]?.generated;
  const last = passed.at(-1)?.generated;

  if (position === null || checked === undefined || last === undefined) {
    return diagnostic;
  }

  const isInside = position <= last.end;
  const distance = position - (isInside ? last.start : last.end);
  return { ...diagnostic, position: (isInside ? checked.start : checked.end) + distance };
}

function resolveColumns(analysis: Analysis, described: readonly DescribedColumn[]): Column[] {
  const { params, tree, snapshot, catalog, options, builtins, parser, unreadViews } = analysis;
  const first = ast.getFirstStatementNode(tree);
  const statement = ast.toStatement(first);
  const [, body] = statement;
  const expressions = listTargetExpressions(body);
  const catalogApplies = !hasNullingClause(tree);
  const shown = ast.isSingleSettingShown(first) ? SHOWN_SETTING : null;
  const conditions = new CheckConditionReader({ catalog, parser });
  const checked = new CheckedTypeResolver({ catalog, options, conditions });
  const shapes = new JsonShapeBuilder({
    policy: options.arrayElements,
    checked: new CheckedShapeResolver({ conditions, builtins }),
  });

  const derived = new DerivedNullabilityResolver({
    policy: options.arrayElements,
    checked,
    shapes,
  });

  const context = { snapshot, catalog, params, builtins, derived, parser, unreadViews };
  const scope = scopeBuilder.buildExpressionScope({ statement, context });
  const sources = derived.listOutputSources(scope);

  return described.map((column, index) => {
    const origin =
      column.tableOid === 0 ? null : { table: column.tableOid, column: column.columnNumber };

    const stored = catalog.findStoredColumn(origin);
    const source = sources[index] ?? null;
    const node = expressions[index] ?? (source?.kind === "expression" ? source.node : undefined);
    const sourceType = builtins.resolveSourceType(source ?? { kind: "expression", scope, node });
    const sourceOid = isType(sourceType) ? sourceType.oid : 0;
    const type = checked.resolve({ described: column, stored, sourceOid });

    const depth = type.kind === "array" ? derived.resolveArrayDepth({ scope, source, node }) : 0;
    const json = shapes.resolveColumn({ scope, node: expressions[index], source, type, depth });

    const constant =
      derived.resolveSetOperationColumn({ scope, index, type: json.type }) ??
      resolveJsonNullCast(snapshot, expressions[index]) ??
      constantLiterals.resolveTypedConstant({
        catalog,
        expression: expressions[index],
        described: type,
      });

    const nullability =
      shown ??
      scopes.findGroupingNull(scope, node) ??
      constant?.nullability ??
      json.nullability ??
      expressionNullability.resolveExpressionNullability({
        scope,
        expression: node,
        describedAsColumn: origin !== null,
      }) ??
      derived.resolveOutputNullability(scope, source) ??
      (catalogApplies ? catalog.resolveNullability(stored) : UNPROVEN);

    const refined = derived.resolveOutputType({
      scope,
      source,
      node,
      described: constant?.type ?? json.type,
      depth,
    });

    return { name: column.name, type: refined, nullability, origin };
  });
}

const SHOWN_SETTING = buildNonnull("shown-setting-never-null");

function readKind(tree: ParseResult): QueryAnalysis["kind"] {
  const [kind, body] = ast.getFirstStatement(tree);
  return body.mergeWhenClauses === undefined ? kind : "merge";
}

function buildFailed(kind: QueryAnalysis["kind"], diagnostic: Diagnostic): QueryAnalysis {
  return { kind, columns: null, params: [], diagnostics: [diagnostic], calls: [], unreadViews: [] };
}
