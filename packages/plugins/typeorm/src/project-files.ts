import fs from "fs";
import path from "path";
import { escapePath, globSync } from "tinyglobby";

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

export function findRealPath(file: string): string {
  return fs.existsSync(file) ? fs.realpathSync.native(file) : file;
}

export function listSourceFiles(pattern: string): string[] {
  return globSync(toGlob(pattern), { absolute: true })
    .filter((file) => /(?<!\.d)\.[cm]?[jt]s$/.test(file))
    .map((file) => path.normalize(file))
    .sort();
}

function toGlob(pattern: string): string {
  const existing = findExistingPath(pattern);
  const rest = pattern.slice(existing.length);
  return escapePath(toPortablePath(existing)) + toPortablePath(rest);
}

function findExistingPath(file: string): string {
  return fs.existsSync(file) ? file : findExistingPath(path.dirname(file));
}

function toPortablePath(file: string): string {
  return path.sep === "\\" ? file.replaceAll("\\", "/") : file;
}
