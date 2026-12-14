import fs from "node:fs";
import path from "node:path";
import { type Group, SUITE, parseGroup, formatGroup } from "./group-file.ts";

export interface Corpus {
  readonly groups: readonly Group[];
  readonly problems: readonly string[];
}

export class CorpusDirectoryHandle {
  readonly root: string;

  constructor(root: string) {
    this.root = root;
  }

  listGroupIds(): string[] {
    return this.listSafeqlGroupIds();
  }

  getGroupFile(groupId: string): string {
    return path.join(this.root, `${groupId}.sql`);
  }

  loadCorpus(): Corpus {
    const ids = this.listGroupIds();
    const known = new Set(ids.map((id) => `${id}.sql`));

    const problems = this.listFilesUnder("")
      .filter((file) => !known.has(file))
      .map((file) => `${file}: not a group file`);

    const groups = ids.flatMap((id) => {
      const text = fs.readFileSync(this.getGroupFile(id), "utf8");

      try {
        const group = parseGroup(id, text);

        if (formatGroup(group) !== text) {
          problems.push(`${id}.sql: not in the form formatGroup writes`);
        }

        return [group];
      } catch (error) {
        problems.push(error instanceof Error ? error.message : String(error));
        return [];
      }
    });

    return { groups, problems };
  }

  private listFilesUnder(dir: string): string[] {
    return fs.readdirSync(path.join(this.root, dir), { withFileTypes: true }).flatMap((entry) => {
      const file = path.posix.join(dir, entry.name);
      return entry.isDirectory() ? this.listFilesUnder(file) : [file];
    });
  }

  private listSafeqlGroupIds(): string[] {
    const suite = path.join(this.root, SUITE.safeql);

    return listAreas(suite).flatMap((area) => {
      return listGroupNames(path.join(suite, area)).map(
        (name) => `${SUITE.safeql}/${area}/${name}`,
      );
    });
  }
}

function listAreas(dir: string): string[] {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

function listGroupNames(dir: string): string[] {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
    .map((entry) => entry.name.slice(0, -".sql".length))
    .sort();
}
