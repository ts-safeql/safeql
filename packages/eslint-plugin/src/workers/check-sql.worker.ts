import {
  runBatch,
  createEngine,
  ResultCache,
  type Diagnostic,
  type Parser,
  type TsType,
  type UnitOutcome,
} from "@ts-safeql/engine";
import { buildInternalFatalError, buildPluginFatalError } from "@ts-safeql/shared";
import { ParseError, parse } from "@ts-safeql/parser";
import { ConnectionOpener } from "../utils/connections";
import { FatalWorkerError } from "../utils/fatal-worker-error";
import { handleSyncCalls } from "./sync-call";
import type {
  EntityRequest,
  EntityResponse,
  FatalError,
  QueryOutcome,
  WorkerRequest,
  WorkerResponse,
} from "./check-sql.messages";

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

export async function handleRequests(
  requests: readonly WorkerRequest[],
): Promise<WorkerResponse[]> {
  const responses: WorkerResponse[] = [];
  for (const request of requests) responses.push(await handleRequest(request));
  return responses;
}

async function handleRequest(request: WorkerRequest): Promise<WorkerResponse> {
  let pluginName: string | undefined;

  try {
    const outcomes = await opener.run(request, (connected) => {
      pluginName = connected.pluginName;

      return runBatch({
        engine,
        host: connected.host,
        cache,
        units: request.units,
        options: request.options,
        renderOptions: request.renderOptions,
      });
    });

    return { version: 2, kind: "outcomes", outcomes: outcomes.map(toQueryOutcome) };
  } catch (error) {
    return { version: 2, kind: "fatal", error: toFatalError(error, pluginName) };
  } finally {
    if (!request.keepAlive) {
      await opener.close(request);
    }
  }
}

export async function handleEntityRequests(
  requests: readonly EntityRequest[],
): Promise<EntityResponse[]> {
  return await Promise.all(requests.map(handleEntityRequest));
}

async function handleEntityRequest(request: EntityRequest): Promise<EntityResponse> {
  try {
    return { kind: "answer", hasEntity: await opener.hasEntity(request) };
  } catch (error) {
    return { kind: "fatal", error: toFatalError(error, undefined) };
  } finally {
    if (!request.keepAlive) {
      await opener.close(request);
    }
  }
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

function toFatalError(error: unknown, pluginName: string | undefined): FatalError {
  if (error instanceof FatalWorkerError) {
    return error.fatal;
  }

  if (pluginName === undefined) {
    return buildInternalFatalError(error);
  }

  return buildPluginFatalError({ plugin: pluginName, error });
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
const opener = new ConnectionOpener();

const handlers = { check: handleRequests, hasEntity: handleEntityRequests };

export type CheckSQLWorkerHandlers = typeof handlers;

handleSyncCalls(handlers);
