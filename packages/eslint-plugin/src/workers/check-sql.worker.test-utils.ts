import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll } from "vitest";
import type { PluginsConnection, WorkerRequest } from "./check-sql.messages";

export function useWorkerProjectDir(): () => string {
  let projectDir: string | undefined;

  beforeAll(() => {
    projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "safeql-worker-plugin-"));
  });

  afterAll(() => {
    if (projectDir !== undefined) {
      fs.rmSync(projectDir, { recursive: true, force: true });
    }
  });

  return () => {
    if (projectDir === undefined) {
      throw new Error("The worker project directory is set up in beforeAll");
    }

    return projectDir;
  };
}

export function buildPluginsConnection(plugins: PluginsConnection["plugins"]): PluginsConnection {
  return {
    kind: "plugins",
    connectionUrl: "postgres://postgres:postgres@localhost:5432/postgres",
    databaseName: null,
    watchMode: false,
    plugins,
  };
}

export function buildWorkerRequest(
  projectDir: string,
  connection: WorkerRequest["connection"],
): WorkerRequest {
  return {
    version: 2,
    projectDir,
    connection,
    keepAlive: false,
    options: { arrayElements: "assume-non-null", checkUnions: false, stringOverrides: {} },
    renderOptions: { overrides: { types: {}, columns: {} }, fieldTransform: null },
    units: [{ id: "0", sql: "SELECT 1 AS one", params: [], sourcemaps: [] }],
  };
}
