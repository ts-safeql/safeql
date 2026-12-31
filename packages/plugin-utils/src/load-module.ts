import { createRequire } from "module";
import path from "path";

export function loadModule(packageName: string, projectDir: string): unknown {
  const projectRequire = createRequire(path.resolve(projectDir, "package.json"));

  try {
    if (isLocalPath(packageName)) {
      const pluginPath = path.resolve(projectDir, packageName);
      const tsx = createRequire(import.meta.url)(`tsx/cjs/api`);
      return tsx.require(pluginPath, import.meta.url);
    }

    return projectRequire(packageName);
  } catch (cause) {
    throw new Error(`SafeQL plugin "${packageName}" could not be loaded. Is it installed?`, {
      cause,
    });
  }
}

export function isLocalPath(packageName: string): boolean {
  return packageName.startsWith(".") || path.isAbsolute(packageName);
}
