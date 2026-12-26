import path from "path";
import { globSync } from "tinyglobby";

export function listSourceFiles(pattern: string): string[] {
  return globSync(toPortablePath(pattern), { absolute: true })
    .filter((file) => /(?<!\.d)\.[cm]?[jt]s$/.test(file))
    .map((file) => path.normalize(file))
    .sort();
}

function toPortablePath(file: string): string {
  return path.sep === "\\" ? file.replaceAll("\\", "/") : file;
}
