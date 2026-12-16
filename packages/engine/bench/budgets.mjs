import fs from "node:fs";
import postgres from "postgres";
import { connectDatabaseHost, DEFAULT_POOL_SIZE } from "../src/host/host.ts";
import { buildDescribeRequests } from "../src/core/testing/catalog-fixture.ts";
import {
  BenchDatabaseHandle,
  countStatements,
  loadBenchQueries,
  startProxy,
} from "../src/host/testing/harness.ts";

const LATENCY_RUNS = 5;
const ONE_WAY_DELAY_MS = 1;
const ROUND_TRIP_DELAY_MS = 25;

async function main() {
  const database = await BenchDatabaseHandle.create();

  try {
    const queries = loadBenchQueries();
    const host = await benchHostStatements(database, queries);
    const latency = await benchDescribeLatency(database, queries);
    const snapshot = await benchSnapshotRoundTrips(database);

    const out = JSON.stringify(
      { queries: queries.length, host, latency, snapshot, nodeVersion: process.version },
      null,
      2,
    );

    const dest = process.argv[2];

    if (dest) {
      fs.writeFileSync(dest, out);
    }

    console.log(out);
  } finally {
    await database.remove();
  }
}

async function benchHostStatements(database, queries) {
  const proxy = await startProxy({ targetPort: database.port });

  const host = connectDatabaseHost({
    databaseUrl: database.buildUrlThrough(proxy.port),
    checkUnions: false,
  });

  await host.resolveRequests(buildDescribeRequests(queries, "file"));
  const describeStatements = countStatements(await proxy.getStats());
  await host.getSnapshot();
  await host.close();
  await proxy.close();

  return { peakRssMB: round(process.resourceUsage().maxRSS / 1024), describeStatements };
}

async function benchSnapshotRoundTrips(database) {
  const firstQuery = await measureRoundTrips(database, async (url) => {
    const pool = postgres(url, { prepare: false, fetch_types: false, onnotice: () => {} });
    const ms = await timed(() => pool`SELECT 1`);
    await pool.end();
    return ms;
  });

  const load = await measureRoundTrips(database, async (url) => {
    const host = connectDatabaseHost({ databaseUrl: url, checkUnions: true });
    const ms = await timed(() => host.getSnapshot());
    await host.close();
    return ms;
  });

  const check = await measureRoundTrips(database, async (url) => {
    const host = connectDatabaseHost({ databaseUrl: url, checkUnions: true });
    await host.getSnapshot();
    const ms = await timed(() => host.getSnapshot());
    await host.close();
    return ms;
  });

  return {
    oneWayDelayMs: ROUND_TRIP_DELAY_MS,
    loadRoundTrips: Math.round(load.roundTrips - firstQuery.roundTrips + 1),
    checkRoundTrips: Math.round(check.roundTrips),
    msLoad: load.msDelayed,
    msFirstQuery: firstQuery.msDelayed,
    msCheck: check.msDelayed,
  };
}

async function measureRoundTrips(database, timeRun) {
  const msDirect = await timeThroughProxy(database, 0, timeRun);
  const msDelayed = await timeThroughProxy(database, ROUND_TRIP_DELAY_MS, timeRun);
  return { msDelayed, roundTrips: (msDelayed - msDirect) / (2 * ROUND_TRIP_DELAY_MS) };
}

async function timeThroughProxy(database, oneWayDelayMs, timeRun) {
  const proxy = await startProxy({ targetPort: database.port, oneWayDelayMs });
  const url = database.buildUrlThrough(proxy.port);
  const timings = [];

  for (let run = 0; run < LATENCY_RUNS; run++) {
    timings.push(await timeRun(url));
  }

  await proxy.close();
  return round(median(timings));
}

async function benchDescribeLatency(database, queries) {
  const proxy = await startProxy({ targetPort: database.port, oneWayDelayMs: ONE_WAY_DELAY_MS });
  const url = database.buildUrlThrough(proxy.port);
  const pool = postgres(url, { max: DEFAULT_POOL_SIZE, onnotice: () => {} });
  await Promise.all(Array.from({ length: DEFAULT_POOL_SIZE }, () => pool`SELECT 1`));
  const host = connectDatabaseHost({ databaseUrl: url, checkUnions: false });
  await host.resolveRequests(buildDescribeRequests(queries, "warm"));
  const poolTimings = [];
  const hostTimings = [];

  for (let run = 0; run < LATENCY_RUNS; run++) {
    const requests = buildDescribeRequests(queries, `pool${run}`);
    poolTimings.push(await timed(() => describeThroughPool(pool, requests)));
    hostTimings.push(
      await timed(() => host.resolveRequests(buildDescribeRequests(queries, `host${run}`))),
    );
  }

  await host.close();
  await pool.end();
  await proxy.close();
  const msHost = median(hostTimings);
  const msPool = median(poolTimings);

  return {
    oneWayDelayMs: ONE_WAY_DELAY_MS,
    msHostDescribes: round(msHost),
    msPoolDescribes: round(msPool),
    hostToPoolRatio: round(msHost / msPool),
  };
}

function describeThroughPool(pool, requests) {
  const describes = requests.map((request) => {
    return pool
      .unsafe(request.sql)
      .describe()
      .catch(() => null);
  });

  return Promise.all(describes);
}

function median(values) {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
}

async function timed(run) {
  const start = performance.now();
  await run();
  return performance.now() - start;
}

function round(value) {
  return Number(value.toFixed(2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
