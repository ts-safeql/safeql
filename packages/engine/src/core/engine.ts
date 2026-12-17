import type { ParseResult } from "@pgsql/types";
import { toCatalogAccessor, type CatalogSnapshot, type CatalogSnapshotAccessor } from "./catalog";
import { UNPROVEN, buildNonnull } from "./rules";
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
import { JsonShapeBuilder } from "./json";
import { resolveJsonNullCast } from "./json-paths";
import { ParameterValueChecker } from "./parameter-values";
import { scopeBuilder } from "./relations";
import { scopes } from "./scope";
import { CatalogBuiltinResolver } from "./builtins";
import type {
  DescribedColumn,
  EngineOptions,
  HostReplies,
  HostRequest,
  QueryAnalysis,
  QueryUnit,
  StatementKind,
} from "./types";
import type { Column } from "../render/render";

export type ParseOutcome = Readonly<
  { ok: true; tree: ParseResult } | { ok: false; error: DatabaseError }
>;

export interface ParsedUnit {
  readonly unit: QueryUnit;
  readonly parsed: ParseOutcome;
  readonly describe: HostRequest;
}

export interface ResolveAnalysisParams {
  readonly parsedUnit: ParsedUnit;
  readonly snapshot: CatalogSnapshot;
  readonly replies: HostReplies;
  readonly options: EngineOptions;
}

export interface ListValueChecksParams {
  readonly parsedUnit: ParsedUnit;
  readonly snapshot: CatalogSnapshot;
  readonly replies: HostReplies;
}

export interface Engine {
  parseUnit(unit: QueryUnit): ParsedUnit;
  listValueChecks(params: ListValueChecksParams): readonly HostRequest[];
  resolveAnalysis(params: ResolveAnalysisParams): QueryAnalysis;
}

export interface Parser {
  parse(sql: string): ParseOutcome;
}

interface Analysis {
  readonly unit: QueryUnit;
  readonly tree: ParseResult;
  readonly snapshot: CatalogSnapshot;
  readonly catalog: CatalogSnapshotAccessor;
  readonly options: EngineOptions;
  readonly builtins: CatalogBuiltinResolver;
  readonly parser: Parser;
}

export function createEngine(parser: Parser): Engine {
  return {
    parseUnit(unit) {
      const parsed = parser.parse(unit.sql);
      return { unit, parsed, describe: buildMainDescribe(unit.sql) };
    },

    listValueChecks({ parsedUnit, snapshot, replies }) {
      const { unit, parsed, describe } = parsedUnit;
      const reply = replies.get(describe.id);

      if (!parsed.ok || reply?.kind !== "described") {
        return [];
      }

      const catalog = toCatalogAccessor(snapshot);
      const { tree } = parsed;
      return new ParameterValueChecker({ catalog, unit, tree, types: reply.params }).listRequests();
    },

    resolveAnalysis({ parsedUnit, snapshot, replies, options }) {
      const { unit, parsed } = parsedUnit;
      const reply = replies.get(buildMainDescribe(unit.sql).id);
      const [kind] = parsed.ok ? ast.getFirstStatement(parsed.tree) : (["command"] as const);

      if (reply === undefined) {
        return buildFailed(kind, [buildInternalError("the main describe got no reply")]);
      }

      if (reply.kind === "error") {
        return buildFailed(kind, [buildPostgresError(reply.error)]);
      }

      if (!parsed.ok) {
        return buildFailed(kind, [buildPostgresError(parsed.error)]);
      }

      const catalog = toCatalogAccessor(snapshot);
      const builtins = new CatalogBuiltinResolver({ catalog, params: reply.params });

      const analysis = {
        unit,
        tree: parsed.tree,
        snapshot,
        catalog,
        options,
        builtins,
        parser,
      };

      const columns = reply.columns === null ? null : resolveColumns(analysis, reply.columns);

      const diagnostics = new StatementDiagnosticBuilder({
        catalog,
        parser,
        sql: unit.sql,
        tree: parsed.tree,
      }).listDiagnostics(columns);

      const { tree } = parsed;
      const values = new ParameterValueChecker({ catalog, unit, tree, types: reply.params });

      const params = reply.params.map((oid, index) => ({ index: index + 1, oid }));

      return {
        kind,
        columns,
        params,
        diagnostics: [...diagnostics, ...values.listDiagnostics(replies)],
        calls: builtins.listResolvedCalls(parsed.tree),
      };
    },
  };
}

function buildMainDescribe(sql: string): HostRequest {
  return { id: `main:${sql}`, sql };
}

function resolveColumns(analysis: Analysis, described: readonly DescribedColumn[]): Column[] {
  const { unit, tree, snapshot, catalog, options, builtins, parser } = analysis;
  const first = ast.getFirstStatementNode(tree);
  const statement = ast.toStatement(first);
  const [, body] = statement;
  const expressions = listTargetExpressions(body);
  const catalogApplies = !hasNullingClause(tree);
  const shown = ast.isSingleSettingShown(first) ? SHOWN_SETTING : null;
  const derived = new DerivedNullabilityResolver(options.arrayElements);
  const context = { snapshot, catalog, params: unit.params, builtins, derived, parser };
  const scope = scopeBuilder.buildExpressionScope({ statement, context });
  const sources = derived.listOutputSources(scope);
  const checked = new CheckedTypeResolver({ catalog, options, parser });
  const shapes = new JsonShapeBuilder({ policy: options.arrayElements });

  return described.map((column, index) => {
    const origin =
      column.tableOid === 0 ? null : { table: column.tableOid, column: column.columnNumber };

    const stored = catalog.findStoredColumn(origin);
    const type = checked.resolve(column, stored);
    const source = sources[index] ?? null;
    const node = expressions[index] ?? (source?.kind === "expression" ? source.node : undefined);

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

function buildFailed(kind: StatementKind, diagnostics: readonly Diagnostic[]): QueryAnalysis {
  return { kind, columns: null, params: [], diagnostics, calls: [] };
}
