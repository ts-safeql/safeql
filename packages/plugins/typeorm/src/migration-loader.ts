import type * as TypeORM from "typeorm";
import { buildMigrationsError } from "./errors";
import { listSourceFiles } from "./project-files";
import type { ProjectModules } from "./project-modules";

export type MigrationClass = new () => TypeORM.MigrationInterface;

export class MigrationLoader {
  constructor(private readonly modules: ProjectModules) {}

  load(sources: readonly string[]): MigrationClass[] {
    const classes = [...new Set(sources.flatMap((source) => this.loadPattern(source)))];

    if (classes.length === 0) {
      throw buildMigrationsError("SafeQL found no migrations to build the database from.");
    }

    return classes;
  }

  private loadPattern(pattern: string): MigrationClass[] {
    const files = listSourceFiles(pattern);

    if (files.length === 0) {
      throw buildMigrationsError(
        `No migration file matches "${pattern}". If it points at build output, list the source files instead.`,
      );
    }

    const classes = files
      .flatMap((file) => this.modules.listExports(file))
      .filter(isMigrationClass);

    if (classes.length === 0) {
      throw buildMigrationsError(`No file that matches "${pattern}" exports a TypeORM migration.`);
    }

    return classes;
  }
}

function isMigrationClass(value: unknown): value is MigrationClass {
  if (typeof value !== "function") {
    return false;
  }

  return typeof value.prototype?.up === "function" || (isClass(value) && hasUpProperty(value));
}

function isClass(value: object): value is new () => object {
  return /^class\b/.test(Function.prototype.toString.call(value));
}

function hasUpProperty(value: new () => object): boolean {
  try {
    return "up" in new value();
  } catch {
    return false;
  }
}
