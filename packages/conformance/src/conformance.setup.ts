import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    readonly conformance: {
      readonly url: string;
      readonly update: boolean;
      readonly poolSize: number;
    };
  }
}

export default function registerConformanceContext(project: TestProject): void {
  const url = process.env.CONFORMANCE_DATABASE_URL;

  if (url === undefined) {
    throw new Error("set CONFORMANCE_DATABASE_URL to the PostgreSQL server the suite runs on");
  }

  project.provide("conformance", {
    url,
    update: project.config.snapshotOptions.updateSnapshot === "all",
    poolSize: project.config.maxConcurrency,
  });
}
