import fs from "fs";
import path from "path";
import { globSync } from "tinyglobby";

export function findFileAbove(folder: string, name: string): string | undefined {
  const file = path.join(folder, name);
  const parent = path.dirname(folder);

  if (fs.existsSync(file)) {
    return file;
  }

  return parent === folder ? undefined : findFileAbove(parent, name);
}

export function findPackageFolder(folder: string): string {
  const manifest = findFileAbove(folder, "package.json");
  return manifest === undefined ? folder : path.dirname(manifest);
}

export function listSourceFiles(pattern: string): string[] {
  return globSync(toPortablePath(pattern), { absolute: true })
    .filter((file) => /(?<!\.d)\.[cm]?[jt]s$/.test(file))
    .map((file) => path.normalize(file))
    .sort();
}

function toPortablePath(file: string): string {
  return path.sep === "\\" ? file.replaceAll("\\", "/") : file;
}
