import { createHash } from "node:crypto";
import type {
  EngineOptions,
  HostReplies,
  HostReply,
  HostRequest,
  QueryAnalysis,
  QueryUnit,
  UnitOutcome,
} from "./core/types";
import { buildInternalError } from "./core/diagnostics";
import type { Engine, ParsedUnit } from "./core/engine";
import { type RenderOptions, render } from "./render/render";
import type { ResultCache, ResultCacheKey } from "./host/cache";
import type { PostgresDatabaseHost } from "./host/host";

export interface RunBatchParams {
  readonly engine: Engine;
  readonly host: {
    readonly getSnapshot: PostgresDatabaseHost["getSnapshot"];
    resolveRequests: PostgresDatabaseHost["resolveRequests"];
  };
  readonly cache: ResultCache;
  readonly units: readonly QueryUnit[];
  readonly options: EngineOptions;
  readonly renderOptions: RenderOptions;
}

type Pending = Readonly<{ index: number; key: ResultCacheKey; parsedUnit: ParsedUnit }>;

export async function runBatch(params: RunBatchParams): Promise<readonly UnitOutcome[]> {
  const { engine, host, cache, units, options, renderOptions } = params;
  const snapshot = await host.getSnapshot();
  const optionsHash = hash([options, renderOptions]);
  const outcomes: UnitOutcome[] = new Array(units.length);
  const pending: Pending[] = [];

  units.forEach((unit, index) => {
    const { sql, params: facts, sent } = unit;

    const key: ResultCacheKey = {
      fingerprint: snapshot.fingerprint,
      optionsHash,
      sql,
      paramsHash: hash([facts, sent?.sql, sent?.params]),
    };

    const cached = cache.get(key);

    if (cached !== undefined) {
      outcomes[index] = { ...cached, id: unit.id };
      return;
    }

    try {
      pending.push({ index, key, parsedUnit: engine.parseUnit(unit) });
    } catch (error) {
      outcomes[index] = buildFailedOutcome(unit.id, error);
    }
  });

  if (pending.length === 0) {
    return outcomes;
  }

  const describes = pending.flatMap(({ parsedUnit }) => parsedUnit.describes);
  const described = await host.resolveRequests(pickUniqueById(describes));

  const listValueChecks = (parsedUnit: ParsedUnit) => {
    return engine.listValueChecks({ parsedUnit, snapshot, replies: described });
  };

  const checks = pending.flatMap(({ parsedUnit }) => listValueChecks(parsedUnit));
  const checked = checks.length > 0 ? await host.resolveRequests(pickUniqueById(checks)) : [];
  const replies: HostReplies = new Map([...described, ...checked]);

  const buildOutcome = (id: string, analysis: QueryAnalysis): UnitOutcome => {
    if (analysis.diagnostics.length > 0) {
      return { id, kind: "diagnostics", diagnostics: analysis.diagnostics };
    }

    const { arrayElements } = options;
    const rendered = render({ analysis, snapshot, arrayElements, options: renderOptions });
    return { id, kind: "ok", analysis, rendered };
  };

  for (const { index, key, parsedUnit } of pending) {
    const { id } = parsedUnit.unit;

    try {
      const analysis = engine.resolveAnalysis({ parsedUnit, snapshot, replies, options });
      const outcome = buildOutcome(id, analysis);
      const requests = [...parsedUnit.describes, ...listValueChecks(parsedUnit)];

      if (!requests.some((request) => isTransientError(replies.get(request.id)))) {
        cache.set(key, outcome);
      }

      outcomes[index] = outcome;
    } catch (error) {
      outcomes[index] = buildFailedOutcome(id, error);
    }
  }

  return outcomes;
}

function buildFailedOutcome(id: string, error: unknown): UnitOutcome {
  const diagnostics = [buildInternalError(formatFailure(error))];
  return { id, kind: "diagnostics", diagnostics };
}

function formatFailure(error: unknown): string {
  if (error instanceof RangeError && error.message === "Maximum call stack size exceeded") {
    return "This query is nested too deeply for SafeQL to analyze";
  }

  const message = error instanceof Error ? error.message : String(error);
  return `SafeQL could not analyze this query: ${message}`;
}

function isTransientError(reply: HostReply | undefined): boolean {
  return reply?.kind === "error" && reply.isTransient === true;
}

function hash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function pickUniqueById(requests: readonly HostRequest[]): HostRequest[] {
  return [...new Map(requests.map((request) => [request.id, request])).values()];
}
