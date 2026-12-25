import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout } from "node:timers/promises";

export async function readRegressionFiles(tag: string): Promise<Map<string, string>> {
  const directory = join(import.meta.dirname, `../node_modules/.cache/postgres/regress-${tag}`);

  if (!existsSync(directory)) {
    await saveRegressionFiles(tag, directory);
  }

  const names = readdirSync(directory).sort();
  return new Map(names.map((name) => [name, readFileSync(join(directory, name), "utf8")]));
}

const SOURCE = "https://raw.githubusercontent.com/postgres/postgres";
const DOWNLOADS_AT_ONCE = 8;
const ATTEMPTS = 3;

async function saveRegressionFiles(tag: string, directory: string): Promise<void> {
  mkdirSync(dirname(directory), { recursive: true });
  const unfinished = mkdtempSync(`${directory}-`);
  const schedule = await readUrl(`${SOURCE}/${tag}/src/test/regress/parallel_schedule`);

  const pending = [...schedule.matchAll(/^test:(?<names>.*)$/gm)].flatMap((line) => {
    return line.groups?.names.match(/[\w.]+/g) ?? [];
  });

  const saveNext = async (): Promise<void> => {
    for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
      const text = await readUrl(`${SOURCE}/${tag}/src/test/regress/sql/${name}.sql`);
      writeFileSync(join(unfinished, `${name}.sql`), text);
    }
  };

  await Promise.all(Array.from({ length: DOWNLOADS_AT_ONCE }, saveNext));
  renameSync(unfinished, directory);
}

async function readUrl(url: string): Promise<string> {
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetch(url);

    if (response.ok) {
      return response.text();
    }

    if (attempt === ATTEMPTS) {
      throw new Error(`${url} answered ${response.status}`);
    }

    await setTimeout(attempt * 1000);
  }
}
