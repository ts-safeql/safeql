import fs from "node:fs";

const [baseFile, prFile, gateKey, thresholdArg, title] = process.argv.slice(2);
if (!baseFile || !prFile || !gateKey) {
  console.error("Usage: compare.mjs <base.json> <pr.json> <gateMetric> [thresholdPct=25] [title]");
  process.exit(1);
}
const threshold = thresholdArg === undefined ? 25 : Number(thresholdArg);
if (!Number.isFinite(threshold) || threshold < 0) {
  console.error(`Invalid threshold: ${thresholdArg}`);
  process.exit(1);
}

function loadMetrics(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    console.error(`Could not read benchmark metrics from ${file}: ${error.message}`);
    process.exit(1);
  }
}

const base = loadMetrics(baseFile);
const pr = loadMetrics(prFile);

const keys = Object.keys(base).filter(
  (k) => k.startsWith("ms") && Number.isFinite(base[k]) && Number.isFinite(pr[k]),
);
if (!keys.includes(gateKey)) {
  console.error(`Gate metric "${gateKey}" missing or non-numeric in the bench output`);
  process.exit(1);
}

const pct = (k) => ((pr[k] - base[k]) / base[k]) * 100;
const fmt = (d) => `${d >= 0 ? "+" : ""}${d.toFixed(1)}%`;
const canGate = base[gateKey] > 0;
const gateDelta = canGate ? pct(gateKey) : 0;
const status = getStatus();
function getStatus() {
  if (!canGate) {
    return "ungated";
  }

  if (gateDelta >= threshold) {
    return "regressed";
  }

  return gateDelta < -10 ? "improved" : "noise";
}

const emoji = { ungated: "⚪️", regressed: "🔴", improved: "🟢", noise: "⚪️" }[status];

const rows = keys.map((k) => {
  const delta = base[k] > 0 ? fmt(pct(k)) : "n/a";
  return `| ${k}${k === gateKey ? " (gate)" : ""} | ${base[k]} | ${pr[k]} | ${delta} |`;
});

const verdict = {
  ungated: `\`${gateKey}\` baseline is 0; nothing to gate on.`,
  regressed: `⚠️ **\`${gateKey}\` ${fmt(gateDelta)} vs base** (threshold ${threshold}%). Same-runner comparison, so this is a real regression.`,
  improved: `\`${gateKey}\` ${fmt(gateDelta)} vs base. 🎉`,
  noise: `\`${gateKey}\` ${fmt(gateDelta)} vs base, within noise.`,
}[status];

const summary = [
  `### ${emoji} ${title ?? "performance"}`,
  "",
  "| metric | base | PR | Δ |",
  "| --- | --- | --- | --- |",
  ...rows,
  "",
  verdict,
].join("\n");

console.log(summary);
const out = process.env.GITHUB_STEP_SUMMARY;
if (out) {
  fs.appendFileSync(out, summary + "\n");
}

if (status === "regressed") {
  console.error(`\nRegression ${fmt(gateDelta)} exceeds threshold ${threshold}%`);
  process.exit(1);
}
