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
import { hasSqlDetails, loadModule, parseSync } from "libpg-query";
import v8 from "node:v8";
import { ConnectionOpener, FatalWorkerError } from "../utils/connections";
import { handleSyncCalls } from "./sync-call";
import type { FatalError, QueryOutcome, WorkerRequest, WorkerResponse } from "./check-sql.messages";

for (const flag of ["--no-wasm-dynamic-tiering", "--no-wasm-tier-up"]) {
  v8.setFlagsFromString(flag);
}

const parser: Parser = {
  parse(sql) {
    try {
      return { ok: true, tree: parseSync(sql) };
    } catch (error) {
      const cursor = hasSqlDetails(error) ? error.sqlDetails?.cursorPosition : undefined;
      const position = cursor === undefined ? null : cursor + 1;
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, error: { message, code: null, position, hint: null } };
    }
  },
};

export async function handleRequests(
  requests: readonly WorkerRequest[],
): Promise<WorkerResponse[]> {
  await loadModule();
  const responses: WorkerResponse[] = [];
  for (const request of requests) responses.push(await handleRequest(request));
  return responses;
}

async function handleRequest(request: WorkerRequest): Promise<WorkerResponse> {
  let pluginName: string | undefined;

  try {
    const connected = await opener.open(request);
    pluginName = connected.pluginName;

    const outcomes = await runBatch({
      engine,
      host: connected.host,
      cache,
      units: request.units,
      options: request.options,
      renderOptions: request.renderOptions,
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

function toQueryOutcome(outcome: UnitOutcome): QueryOutcome {
  if (outcome.kind === "diagnostics") {
    return { kind: "diagnostics", diagnostics: outcome.diagnostics };
  }

  const { output } = outcome.rendered;

  if (output !== null && isDeeperThan(output, MAX_TYPE_DEPTH)) {
    return { kind: "diagnostics", diagnostics: [TOO_DEEP_TO_CHECK] };
  }

  return { kind: "ok", output };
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

export type CheckSQLWorkerHandler = typeof handleRequests;

handleSyncCalls(handleRequests);
