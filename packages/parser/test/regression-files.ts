import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";

export function readRegressionFiles(tag: string): Map<string, string> {
  const directory = join(import.meta.dirname, `../node_modules/.cache/postgres/regress-${tag}`);

  if (!existsSync(directory)) {
    saveRegressionFiles(tag, directory);
  }

  const names = readdirSync(directory).sort();
  return new Map(names.map((name) => [name, readFileSync(join(directory, name), "utf8")]));
}

const SOURCE = "https://raw.githubusercontent.com/postgres/postgres";
const DOWNLOAD = ["--silent", "--fail", "--location", "--retry", "3"];
const INTO_FILES = ["--fail-early", "--parallel", "--remote-name-all", "--output-dir"];

function saveRegressionFiles(tag: string, directory: string): void {
  mkdirSync(dirname(directory), { recursive: true });
  const unfinished = mkdtempSync(`${directory}-`);
  const source = `${SOURCE}/${tag}/src/test/regress`;
  const schedule = execFileSync("curl", [...DOWNLOAD, `${source}/parallel_schedule`]).toString();

  const urls = [...schedule.matchAll(/^test:(?<names>.*)$/gm)].flatMap((line) => {
    const names = line.groups?.names.match(/[\w.]+/g) ?? [];
    return names.map((name) => `${source}/sql/${name}.sql`);
  });

  execFileSync("curl", [...DOWNLOAD, ...INTO_FILES, unfinished, ...urls]);
  renameSync(unfinished, directory);
}
