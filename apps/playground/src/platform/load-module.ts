const modules = new Map<string, unknown>();

export function addModule(name: string, module: unknown): void {
  modules.set(name, module);
}

/** SafeQL loads a plugin while ESLint runs, so the playground loads it before. */
export function loadModule(name: string): unknown {
  return modules.get(name);
}

export function isLocalPath(): boolean {
  return false;
}
