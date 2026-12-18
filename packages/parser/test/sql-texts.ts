import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { readRegressionFiles } from "./regression-files";
import { splitStatements } from "./statements";

export type SqlText = {
  readonly source: string;
  readonly sql: string;
};

const CORPUS = join(import.meta.dirname, "../../conformance/corpus");
const MIN_VERSION = /^--# min_version (?<version>\d+)$/m;

export function readCorpusTexts(serverVersion: number): SqlText[] {
  return listFiles(CORPUS).flatMap((file) => {
    const source = relative(CORPUS, file);
    const text = readFileSync(file, "utf8");
    const minVersion = Number(MIN_VERSION.exec(text)?.groups?.version ?? 0);

    if (minVersion > serverVersion) {
      return [];
    }

    return text
      .split(/^--[#>].*$/m)
      .map((block) => block.trim())
      .filter((sql) => sql !== "")
      .map((sql) => ({ source, sql }));
  });
}

export async function readRegressionTexts(tag: string): Promise<SqlText[]> {
  const files = await readRegressionFiles(tag);

  return [...files].flatMap(([name, text]) => {
    return splitStatements(text).map((sql) => ({ source: name, sql }));
  });
}

function listFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);

    if (entry.isDirectory()) {
      return listFiles(path);
    }

    return entry.name.endsWith(".sql") ? [path] : [];
  });
}
