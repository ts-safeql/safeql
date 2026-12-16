import fs from "node:fs";

const [budgetsFile] = process.argv.slice(2);

if (!budgetsFile) {
  console.error("Usage: budget-report.mjs <budgets.json>");
  process.exit(1);
}

const { queries, host, latency, snapshot } = JSON.parse(fs.readFileSync(budgetsFile, "utf8"));

const rows = [
  buildBudgetRow({
    budget: "Peak memory",
    limit: 160,
    measured: host.peakRssMB,
    unit: " MB",
    how: `host, ${queries} describes and one catalog load, \`process.resourceUsage().maxRSS\``,
  }),
  buildBudgetRow({
    budget: "Describe statements",
    limit: queries,
    measured: host.describeStatements,
    unit: "",
    how: `host, ${queries} describes in one host call`,
  }),
  buildBudgetRow({
    budget: `Snapshot load round trips at ${snapshot.oneWayDelayMs} ms one-way`,
    limit: 1,
    measured: snapshot.loadRoundTrips,
    unit: "",
    how: `fresh host vs one query on a new connection; every statement goes out at once, so loading waits one round trip after connecting (${snapshot.msLoad} vs ${snapshot.msFirstQuery} ms)`,
  }),
  buildBudgetRow({
    budget: `Catalog check round trips at ${snapshot.oneWayDelayMs} ms one-way`,
    limit: 1,
    measured: snapshot.checkRoundTrips,
    unit: "",
    how: `warm host; each batch sends one checksum statement before trusting the loaded snapshot (${snapshot.msCheck} ms)`,
  }),
  buildBudgetRow({
    budget: `Describe latency at ${latency.oneWayDelayMs} ms one-way`,
    limit: 1.2,
    measured: latency.hostToPoolRatio,
    unit: " ×",
    how: `host vs a warm postgres.js pool, same run (${latency.msHostDescribes} vs ${latency.msPoolDescribes} ms)`,
  }),
];

const failed = rows.filter((row) => row.failed);

const summary = [
  `### ${failed.length > 0 ? "🔴" : "🟢"} Engine budgets`,
  "",
  "| budget | limit | measured | | how |",
  "| --- | --- | --- | --- | --- |",
  ...rows.map((row) => {
    return `| ${row.budget} | ${row.limit} | ${row.measured} | ${row.status} | ${row.how} |`;
  }),
].join("\n");

console.log(summary);

if (process.env.GITHUB_STEP_SUMMARY) {
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + "\n");
}

if (failed.length > 0) {
  console.error(`\nOver budget: ${failed.map((row) => row.budget).join(", ")}`);
  process.exit(1);
}

function buildBudgetRow({ budget, limit, measured, unit, how }) {
  return {
    budget,
    limit: `≤ ${limit}${unit}`,
    measured: `${measured}${unit}`,
    how,
    status: measured <= limit ? "🟢" : "🔴",
    failed: measured > limit,
  };
}
