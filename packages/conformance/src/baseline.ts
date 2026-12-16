import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { PACKAGE_ROOT } from "./corpus.ts";

export const BASELINE_PATH = path.join(PACKAGE_ROOT, "baseline.json");

const RATCHETED = [
  "neverNull",
  "uncaughtDropNull",
  "uncaughtWidenToString",
  "uncaughtDropArray",
  "builtinMismatches",
  "sourceMismatches",
  "outerJoinMismatches",
] as const;

type Ratcheted = (typeof RATCHETED)[number];

export type Baseline = Readonly<Record<Ratcheted, Readonly<Record<string, number>>>>;

export function loadBaseline(file: string): Baseline {
  return BASELINE_SCHEMA.parse(JSON.parse(fs.readFileSync(file, "utf8")));
}

const SERVER_COUNTS = z.record(z.string(), z.number().int());

const BASELINE_SCHEMA = z.object({
  neverNull: SERVER_COUNTS,
  uncaughtDropNull: SERVER_COUNTS,
  uncaughtWidenToString: SERVER_COUNTS,
  uncaughtDropArray: SERVER_COUNTS,
  builtinMismatches: SERVER_COUNTS,
  sourceMismatches: SERVER_COUNTS,
  outerJoinMismatches: SERVER_COUNTS,
}) satisfies z.ZodType<Baseline>;

export interface Measured {
  readonly server: string;
  readonly counts: Readonly<Record<Ratcheted, number>>;
}

interface BaselineCheck {
  readonly problems: readonly string[];
  readonly lower: readonly string[];
}

type Comparison =
  { readonly kind: "problem" | "lower"; readonly message: string } | { readonly kind: "held" };

type CompareOptions = { name: string; allowed: number | undefined; measured: number };

function compare({ name, allowed, measured }: CompareOptions): Comparison {
  if (allowed === undefined) {
    return {
      kind: "problem",
      message: `${name}: no value in baseline.json (measured ${measured})`,
    };
  }

  if (measured > allowed) {
    return {
      kind: "problem",
      message: `${name} went up from ${allowed} to ${measured}, above the baseline (lower it in the code, or raise it in baseline.json with a reason in the PR)`,
    };
  }

  if (measured < allowed) {
    return { kind: "lower", message: `${name} went down from ${allowed} to ${measured}` };
  }

  return { kind: "held" };
}

function collectMessages(results: readonly Comparison[], kind: "problem" | "lower"): string[] {
  return results.flatMap((result) => {
    return result.kind === kind && "message" in result ? [result.message] : [];
  });
}

export function buildServerKey(serverMajor: number): string {
  return `pg${serverMajor}`;
}

export function checkBaseline(baseline: Baseline, measured: Measured): BaselineCheck {
  const results = RATCHETED.map((count) => {
    return compare({
      name: `${measured.server}.${count}`,
      allowed: baseline[count][measured.server],
      measured: measured.counts[count],
    });
  });

  return {
    problems: collectMessages(results, "problem"),
    lower: collectMessages(results, "lower"),
  };
}

export function updateBaseline(baseline: Baseline, measured: Measured): Baseline {
  const buildLowered = (count: Ratcheted) => {
    const stored = baseline[count][measured.server] ?? Number.POSITIVE_INFINITY;
    return { ...baseline[count], [measured.server]: Math.min(stored, measured.counts[count]) };
  };

  return {
    neverNull: buildLowered("neverNull"),
    uncaughtDropNull: buildLowered("uncaughtDropNull"),
    uncaughtWidenToString: buildLowered("uncaughtWidenToString"),
    uncaughtDropArray: buildLowered("uncaughtDropArray"),
    builtinMismatches: buildLowered("builtinMismatches"),
    sourceMismatches: buildLowered("sourceMismatches"),
    outerJoinMismatches: buildLowered("outerJoinMismatches"),
  };
}

export function writeBaseline(file: string, baseline: Baseline): void {
  fs.writeFileSync(file, `${JSON.stringify(baseline, null, 2)}\n`);
}
