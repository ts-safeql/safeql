import path from "node:path";
import { fileURLToPath } from "node:url";
import type { EntityRequest, WorkerRequest } from "./check-sql.messages";
import type { CheckSQLWorkerHandlers } from "./check-sql.worker";
import { createSyncCall } from "./sync-call";

const distDir = fileURLToPath(new URL("../../dist", import.meta.url));

const call = createSyncCall<CheckSQLWorkerHandlers>(
  path.join(distDir, "./workers/check-sql.worker.mjs"),
  1000 * 60 * 5,
);

export const workers = {
  check: (requests: readonly WorkerRequest[]) => call("check", requests),
  hasEntity: (requests: readonly EntityRequest[]) => call("hasEntity", requests),
};
