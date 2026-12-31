export class ProjectFiles {
  load(): Record<string, unknown> {
    throw new Error("The API doesn't run code");
  }

  loadPackage(): unknown {
    throw new Error("The API doesn't run code");
  }

  listLoaded(): string[] {
    return [];
  }

  listExports(): unknown[] {
    return [];
  }

  listBuiltExports(): unknown[] {
    return [];
  }

  unload(): void {}
}

export function findUp(): undefined {
  return undefined;
}
