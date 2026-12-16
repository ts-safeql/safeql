import type { Oid } from "@ts-safeql/engine";
import type { ReservedSessionHandle, ReservedSql } from "../db.ts";
import { type SeedColumn, SEED_TYPES } from "../seed/catalog.ts";
import { NULL_VALUE, buildFreshLiteral } from "../seed/samples.ts";
import { ColumnSampleReader } from "../seed/seed.ts";

interface TypeRow {
  readonly oid: number;
  readonly type: string;
  readonly category: string | null;
  readonly kind: string | null;
  readonly base: string | null;
  readonly is_array: boolean;
  readonly element: string | null;
  readonly labels: string[];
}

interface ParamType {
  readonly oid: Oid;
  readonly column: SeedColumn;
}

export async function loadParamTypes(
  connection: ReservedSql,
  oids: readonly Oid[],
): Promise<Map<Oid, ParamType>> {
  if (oids.length === 0) {
    return new Map();
  }

  const rows = await connection.unsafe<TypeRow[]>(TYPES_QUERY, [[...new Set(oids)]]);
  return new Map(rows.map((row) => [row.oid, toParamType(row)]));
}

const TYPES_QUERY = `
  with recursive ${SEED_TYPES}
  select seed_type.type_oid::int as oid,
         format_type(seed_type.type_oid, null) as type,
         seed_type.category,
         seed_type.kind,
         seed_type.base,
         seed_type.is_array,
         seed_type.element,
         seed_type.labels
    from seed_type
   where seed_type.type_oid = any ($1::oid[])`;

function toParamType(row: TypeRow): ParamType {
  return {
    oid: row.oid,
    column: {
      name: row.type,
      type: row.type,
      category: row.category ?? "",
      kind: row.kind ?? "",
      base: row.base ?? "",
      isArray: row.is_array,
      element: row.element ?? "",
      labels: row.labels,
      skipped: false,
      notNull: false,
      constraintLiterals: [],
    },
  };
}

export interface BoundParam {
  readonly type: string;
  readonly samples: readonly string[];
}

type BuildBoundParamsOptions = {
  session: ReservedSessionHandle;
  oids: readonly Oid[];
};

export async function buildBoundParams({
  session,
  oids,
}: BuildBoundParamsOptions): Promise<BoundParam[] | undefined> {
  const types = await loadParamTypes(session.connection, oids);
  const params: BoundParam[] = [];

  for (const oid of oids) {
    const type = types.get(oid);

    if (type === undefined) {
      return undefined;
    }

    params.push({ type: type.column.type, samples: await buildParamSamples(session, type) });
  }

  return params;
}

async function buildParamSamples(
  session: ReservedSessionHandle,
  type: ParamType,
): Promise<string[]> {
  const { column } = type;
  const samples = await new ColumnSampleReader(session, "full").buildColumnSamples(column);

  const fresh = buildFreshLiteral(column, FRESH_PARAMETER_KEY);

  if (fresh === undefined) {
    return samples;
  }

  const isFreshAccepted = await session.isAccepted(fresh);

  if (isFreshAccepted) {
    samples.push(fresh);
  }

  return samples;
}

const FRESH_PARAMETER_KEY = 4_000;

export function buildAssignments(params: readonly BoundParam[]): string[][] {
  if (params.length === 0) {
    return [[]];
  }

  const width = Math.max(...params.map((param) => param.samples.length));

  const inStep = Array.from({ length: width }, (_, row) => {
    return params.map((param) => {
      return formatBoundParam(param, param.samples[row % param.samples.length]);
    });
  });

  const last = params.map((param) => formatBoundParam(param, param.samples.at(-1) ?? NULL_VALUE));
  const others = [buildFirstAssignment(params), last];

  const loneNulls = others.flatMap((assignment) => {
    return params.map((param, index) => {
      return assignment.map((value, at) => {
        return at === index ? formatBoundParam(param, NULL_VALUE) : value;
      });
    });
  });

  return [...inStep, ...loneNulls];
}

export function buildFirstAssignment(params: readonly BoundParam[]): string[] {
  return params.map((param) => {
    return formatBoundParam(
      param,
      param.samples.find((value) => value !== NULL_VALUE) ?? NULL_VALUE,
    );
  });
}

function formatBoundParam(param: BoundParam, value: string): string {
  return `(${value})::${param.type}`;
}
