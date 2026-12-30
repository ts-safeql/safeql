import { buildInternalFatalError, buildPluginFatalError } from "@ts-safeql/shared";
import { ConnectionOpener, FatalWorkerError } from "../utils/connections";
import { runQueries } from "./run-queries";
import { handleSyncCalls } from "./sync-call";
import type { FatalError, WorkerRequest, WorkerResponse } from "./check-sql.messages";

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
    const connected = await opener.open(request);
    pluginName = connected.pluginName;

    const outcomes = await runQueries(connected.host, request);
    return { version: 2, kind: "outcomes", outcomes };
  } catch (error) {
    return { version: 2, kind: "fatal", error: toFatalError(error, pluginName) };
  } finally {
    if (!request.keepAlive) {
      await opener.close(request);
    }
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

const opener = new ConnectionOpener();

export type CheckSQLWorkerHandler = typeof handleRequests;

handleSyncCalls(handleRequests);
