import { fork, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { TestDatabaseProvisioner, type TestDatabaseHandle } from "@ts-safeql/test-utils";
import type postgres from "postgres";
import { afterAll, beforeAll } from "vitest";
import { connectDatabaseHost, type PostgresDatabaseHost } from "../host";
import type { ProxyReply, ProxyStats } from "./proxy-server";

export function useBenchDatabase(): () => BenchDatabaseHandle {
  let database: BenchDatabaseHandle | undefined;

  beforeAll(async () => {
    database = await BenchDatabaseHandle.create();
  });

  afterAll(async () => {
    await database?.remove();
  });

  return () => {
    if (database === undefined) {
      throw new Error("The bench database is set up in beforeAll");
    }

    return database;
  };
}

interface RunThroughProxyOptions<Result> {
  readonly database: BenchDatabaseHandle;
  readonly checkUnions: boolean;
  readonly run: (host: PostgresDatabaseHost) => Promise<Result>;
}

export async function runThroughProxy<Result>({
  database,
  checkUnions,
  run,
}: RunThroughProxyOptions<Result>): Promise<{ result: Result; stats: ProxyStats }> {
  const proxy = await startProxy({ targetPort: database.port });

  const host = connectDatabaseHost({
    checkUnions,
    databaseUrl: database.buildUrlThrough(proxy.port),
  });

  try {
    const result = await run(host).finally(() => host.close());
    return { result, stats: await proxy.getStats() };
  } finally {
    await proxy.close();
  }
}

export class BenchDatabaseHandle {
  readonly sql: postgres.Sql;
  readonly databaseUrl: string;
  readonly port: number;
  private readonly database: TestDatabaseHandle;

  constructor(database: TestDatabaseHandle) {
    this.database = database;
    this.sql = database.sql;
    this.databaseUrl = database.url;
    this.port = Number(new URL(database.url).port || 5432);
  }

  static async create(): Promise<BenchDatabaseHandle> {
    const database = await new TestDatabaseProvisioner().create();

    const schema = fs.readFileSync(path.join(import.meta.dirname, "bench-schema.sql"), "utf8");

    try {
      await database.sql.unsafe(schema);
    } catch (error) {
      await database.remove();
      throw error;
    }

    return new BenchDatabaseHandle(database);
  }

  buildUrlThrough(proxyPort: number): string {
    const url = new URL(this.databaseUrl);
    url.port = String(proxyPort);
    return url.toString();
  }

  remove(): Promise<void> {
    return this.database.remove();
  }
}

export function loadBenchQueries(): string[] {
  const parsed: unknown = JSON.parse(
    fs.readFileSync(path.join(import.meta.dirname, "bench-queries.json"), "utf8"),
  );

  if (!Array.isArray(parsed) || !parsed.every((query) => typeof query === "string")) {
    throw new Error("bench-queries.json must be an array of strings");
  }

  return parsed;
}

interface TcpProxy {
  readonly port: number;
  getStats(): Promise<ProxyStats>;
  close(): Promise<void>;
}

interface StartProxyOptions {
  readonly targetPort: number;
  readonly oneWayDelayMs?: number;
}

export async function startProxy(params: StartProxyOptions): Promise<TcpProxy> {
  const child = fork(
    path.join(import.meta.dirname, "proxy-server.ts"),
    [String(params.targetPort), String(params.oneWayDelayMs ?? 0)],
    { execArgv: [], stdio: ["ignore", "inherit", "inherit", "ipc"] },
  );

  const listening = await waitForReply(child);

  if (listening.kind !== "listening") {
    throw new Error("proxy did not report its port");
  }

  return {
    port: listening.port,
    async getStats() {
      const reply = waitForReply(child);
      child.send("stats");
      const answered = await reply;

      if (answered.kind !== "stats") {
        throw new Error("proxy did not report its stats");
      }

      return answered.stats;
    },
    close: () => closeProxy(child),
  };
}

export function countStatements(stats: ProxyStats): number {
  return (stats.messages.P ?? 0) + (stats.messages.Q ?? 0);
}

function waitForReply(child: ChildProcess) {
  return new Promise<ProxyReply>((resolve, reject) => {
    child.once("message", (message: unknown) => {
      if (isProxyReply(message)) {
        resolve(message);
        return;
      }

      reject(new Error("proxy sent an unknown reply"));
    });

    child.once("exit", (code) => reject(new Error(`proxy exited with ${code}`)));
  });
}

function closeProxy(child: ChildProcess) {
  return new Promise<void>((resolve) => {
    child.once("exit", () => resolve());
    child.disconnect();
  });
}

function isProxyReply(message: unknown): message is ProxyReply {
  if (typeof message !== "object" || message === null || !("kind" in message)) {
    return false;
  }

  switch (message.kind) {
    case "listening":
    case "stats":
      return true;
    default:
      return false;
  }
}
