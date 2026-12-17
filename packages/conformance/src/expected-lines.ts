import { quoteKey, type Diagnostic, type TsType, type UnitOutcome } from "@ts-safeql/engine";
import type { Case } from "./group-file.ts";

interface VersionLine {
  readonly major: number;
}

export class ExpectedLineResolver {
  readonly serverMajor: number;

  constructor(serverMajor: number) {
    this.serverMajor = serverMajor;
  }

  resolveExpected(entry: Case): readonly string[] {
    const overrides = this.listOverrides(entry.versionExpected);
    return overrides.length === 0 ? entry.expected : overrides.map((override) => override.line);
  }

  resolveUnchecked(entry: Case): string | null {
    const [override] = this.listOverrides(entry.versionUnchecked);
    return override === undefined ? entry.unchecked : override.reason;
  }

  private listOverrides<T extends VersionLine>(lines: readonly T[]): readonly T[] {
    const majors = lines
      .map(({ major }) => major)
      .filter((major) => major > EXPECTED_SERVER_MAJOR && major <= this.serverMajor);

    const major = this.serverMajor < EXPECTED_SERVER_MAJOR ? this.serverMajor : Math.max(...majors);

    return lines.filter((line) => line.major === major);
  }
}

export const EXPECTED_SERVER_MAJOR = 17;

export function shouldInferLiteral(base: TsType): boolean {
  return base.kind !== "type" || base.value === "string";
}

export function formatTsType(target: TsType): string {
  switch (target.kind) {
    case "literal":
      return shouldInferLiteral(target.base) ? target.value : formatTsType(target.base);
    case "type":
      return target.value;
    case "union":
      return [...new Set(target.value.map(formatTsType))].join(" | ");
    case "array": {
      const element = formatTsType(target.value);

      return target.value.kind === "union" && element.includes("|")
        ? `(${element})[]`
        : `${element}[]`;
    }
    case "object":
      return formatObjectType(target);
  }
}

type ObjectType = Extract<TsType, { kind: "object" }>;

function formatObjectType(target: ObjectType): string {
  if (target.value.length === 0) {
    return "{ }";
  }

  const entries = target.value.map(([key, value, optional = false]) => {
    const quoted = quoteKey(key);
    return `${optional ? `${quoted}?` : quoted}: ${formatTsType(value)}`;
  });

  return `{ ${entries.join("; ")} }`;
}

export function toSingleLine(text: string): string {
  return text.replaceAll("\r", "").replaceAll("\n", "\\n");
}

function formatDiagnosticLine(diagnostic: Diagnostic): string {
  return `!! ${diagnostic.code}: ${toSingleLine(diagnostic.message)}`;
}

export function renderOutcomeLines(outcome: UnitOutcome): string[] {
  if (outcome.kind === "diagnostics") {
    return outcome.diagnostics.map(formatDiagnosticLine);
  }

  const rows = outcome.rendered.output;

  return [
    rows === null ? "none" : formatTsType(rows),
    ...outcome.analysis.diagnostics.map(formatDiagnosticLine),
  ];
}
