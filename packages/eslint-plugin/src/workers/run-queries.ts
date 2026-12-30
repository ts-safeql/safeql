import {
  runBatch,
  createEngine,
  ResultCache,
  type Diagnostic,
  type Parser,
  type RunBatchParams,
  type TsType,
  type UnitOutcome,
} from "@ts-safeql/engine";
import { ParseError, parse } from "@ts-safeql/parser";
import type { QueryOutcome, WorkerRequest } from "./check-sql.messages";

const parser: Parser = {
  parse(sql) {
    try {
      return { ok: true, tree: parse(sql) };
    } catch (error) {
      const position = error instanceof ParseError ? error.position : null;
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, error: { message, code: null, position, hint: null } };
    }
  },
};

export async function runQueries(
  host: RunBatchParams["host"],
  { units, options, renderOptions }: WorkerRequest,
): Promise<QueryOutcome[]> {
  const outcomes = await runBatch({ engine, host, cache, units, options, renderOptions });
  return outcomes.map(toQueryOutcome);
}

function toQueryOutcome(outcome: UnitOutcome): QueryOutcome {
  if (outcome.kind === "diagnostics") {
    return { kind: "diagnostics", diagnostics: outcome.diagnostics };
  }

  const { output } = outcome.rendered;

  if (output !== null && isDeeperThan(output, MAX_TYPE_DEPTH)) {
    return { kind: "diagnostics", diagnostics: [TOO_DEEP_TO_CHECK] };
  }

  return { kind: "ok", output, statement: outcome.analysis.kind };
}

function isDeeperThan(type: TsType, levels: number): boolean {
  return levels === 0 || listNestedTypes(type).some((nested) => isDeeperThan(nested, levels - 1));
}

function listNestedTypes(type: TsType): readonly TsType[] {
  switch (type.kind) {
    case "type":
    case "literal":
      return [];
    case "union":
      return type.value;
    case "array":
      return [type.value];
    case "object":
      return type.value.map(([, nested]) => nested);
  }
}

const MAX_TYPE_DEPTH = 256;

const TOO_DEEP_TO_CHECK: Diagnostic = {
  code: "internal",
  message: `This query's result type is nested too deeply for SafeQL to check (more than ${MAX_TYPE_DEPTH} levels)`,
  position: null,
  hint: null,
};

const engine = createEngine(parser);
const cache = new ResultCache();
