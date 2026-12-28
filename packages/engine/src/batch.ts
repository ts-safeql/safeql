import { createHash } from "node:crypto";
import type {
  EngineOptions,
  HostReply,
  HostRequest,
  Oid,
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
    readonly readSystemViews: PostgresDatabaseHost["readSystemViews"];
    resolveRequests: PostgresDatabaseHost["resolveRequests"];
  };
  readonly cache: ResultCache;
  readonly units: readonly QueryUnit[];
  readonly options: EngineOptions;
  readonly renderOptions: RenderOptions;
}

type Pending = Readonly<{ index: number; key: ResultCacheKey; parsedUnit: ParsedUnit }>;
type ResolvedUnit = Readonly<{ outcome: UnitOutcome; unreadViews: readonly Oid[] }>;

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

  const replies = new Map<string, HostReply>();
  const asked = new Set<string>();

  const listFollowUps = (parsedUnit: ParsedUnit) => {
    return engine.listFollowUps({ parsedUnit, snapshot, replies, options });
  };

  let requests = pending.flatMap(({ parsedUnit }) => parsedUnit.describes);

  while (requests.length > 0) {
    const replied = await host.resolveRequests(pickUniqueById(requests));
    replied.forEach((reply, id) => replies.set(id, reply));
    requests.forEach(({ id }) => asked.add(id));

    const followUps = pending.flatMap(({ parsedUnit }) => listFollowUps(parsedUnit));
    requests = followUps.filter(({ id }) => !asked.has(id));
  }

  const buildOutcome = (id: string, analysis: QueryAnalysis): UnitOutcome => {
    if (analysis.diagnostics.length > 0) {
      return { id, kind: "diagnostics", diagnostics: analysis.diagnostics };
    }

    const { arrayElements } = options;
    const rendered = render({ analysis, snapshot, arrayElements, options: renderOptions });
    return { id, kind: "ok", analysis, rendered };
  };

  const resolveUnit = ({ key, parsedUnit }: Pending): ResolvedUnit => {
    const { id } = parsedUnit.unit;

    try {
      const analysis = engine.resolveAnalysis({ parsedUnit, snapshot, replies, options });
      const { unreadViews } = analysis;
      const outcome = buildOutcome(id, analysis);
      const requests = [...parsedUnit.describes, ...listFollowUps(parsedUnit)];

      const isTransient = requests.some(({ id }) => isTransientError(replies.get(id)));

      if (unreadViews.length === 0 && !isTransient) {
        cache.set(key, outcome);
      }

      return { outcome, unreadViews };
    } catch (error) {
      return { outcome: buildFailedOutcome(id, error), unreadViews: [] };
    }
  };

  for (const unit of pending) {
    let resolved = resolveUnit(unit);

    while (resolved.unreadViews.length > 0) {
      await host.readSystemViews(snapshot, resolved.unreadViews);
      resolved = resolveUnit(unit);
    }

    outcomes[unit.index] = resolved.outcome;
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
