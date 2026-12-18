import path from "node:path";
import { fileURLToPath } from "node:url";
import type { CheckSQLWorkerHandler } from "./check-sql.worker";
import { createSyncCall } from "./sync-call";

const distDir = fileURLToPath(new URL("../../dist", import.meta.url));

export const workers = {
  check: createSyncCall<CheckSQLWorkerHandler>(
    path.join(distDir, "./workers/check-sql.worker.mjs"),
    1000 * 60 * 5,
  ),
};
