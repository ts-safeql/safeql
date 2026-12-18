import path from "path";
import fs from "fs";

export function findNearestPackageJsonDir(filePath: string): string {
  const start = path.dirname(filePath);
  let dir = start;

  while (!fs.existsSync(path.join(dir, "package.json"))) {
    const parent = path.dirname(dir);

    if (parent === dir) {
      return start;
    }

    dir = parent;
  }

  return dir;
}
