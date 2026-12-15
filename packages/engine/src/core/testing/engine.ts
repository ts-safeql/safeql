import type { ParseResult } from "@pgsql/types";
import { loadModule, parseSync } from "libpg-query";
import { beforeAll } from "vitest";
import {
  createEngine,
  type CatalogSnapshot,
  type EngineOptions,
  type HostReply,
  type Nullability,
  type ParameterTypeFacts,
  type Parser,
  type QueryAnalysis,
} from "../../index";
import {
  OID,
  OPTIONS,
  SNAPSHOT,
  buildComputedColumn,
  buildDescribedReply,
} from "./catalog-fixture";

beforeAll(async () => {
  await loadModule();
});

export const parser: Parser = {
  parse(sql) {
    try {
      return { ok: true, tree: parseSync(sql) };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, error: { message, code: null, position: null, hint: null } };
    }
  },
};

export function parseTree(sql: string): ParseResult {
  return parseSync(sql);
}

interface Settings {
  readonly snapshot?: CatalogSnapshot;
  readonly options?: EngineOptions;
  readonly params?: readonly ParameterTypeFacts[];
}

interface ResolveAnalysisOptions {
  readonly sql: string;
  readonly main: HostReply;
  readonly settings?: Settings;
}

export function resolveAnalysis({
  sql,
  main,
  settings = {},
}: ResolveAnalysisOptions): QueryAnalysis {
  const { snapshot = SNAPSHOT, options = OPTIONS, params = [] } = settings;
  const unit = { id: "unit", sql, params, sourcemaps: [] };
  const replies = new Map<string, HostReply>([[`main:${sql}`, main]]);
  const engine = createEngine(parser);
  return engine.resolveAnalysis({ parsedUnit: engine.parseUnit(unit), snapshot, replies, options });
}

interface ResolveNullabilitiesOptions {
  readonly sql: string;
  readonly names: readonly string[];
  readonly snapshot?: CatalogSnapshot;
}

export function resolveNullabilities({
  sql,
  names,
  snapshot = SNAPSHOT,
}: ResolveNullabilitiesOptions): Nullability["kind"][] {
  const columns = names.map((name) => buildComputedColumn(name, OID.int4));

  const { columns: settled } = resolveAnalysis({
    sql,
    main: buildDescribedReply(...columns),
    settings: { snapshot },
  });

  return (settled ?? []).map((column) => column.nullability.kind);
}
