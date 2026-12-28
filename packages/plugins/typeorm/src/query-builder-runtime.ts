import path from "path";
import { globSync } from "tinyglobby";
import type { DataSource, EntityMetadata, QueryRunner } from "typeorm";
import type * as typeorm from "typeorm";
import { findUp, ProjectFiles } from "./project-files";

export type EntityClass = new () => object;

export type BuilderCall = { name: string; args: unknown[] };

export const PLACEHOLDER = 1;

type MetadataArgsStorage = ReturnType<typeof typeorm.getMetadataArgsStorage>;

type MetadataBuilderModule = {
  EntityMetadataBuilder: new (
    dataSource: DataSource,
    storage: MetadataArgsStorage,
  ) => { build(entities: EntityClass[]): EntityMetadata[] };
};

/** Builds queries with the project's own TypeORM, data source and entities, without a database. */
export class QueryBuilderRuntime {
  private readonly project: ProjectFiles;
  private readonly dataSource: DataSource;
  private readonly sent: string[] = [];

  constructor(private readonly dataSourceFile: string) {
    this.project = new ProjectFiles(path.dirname(dataSourceFile));
    this.dataSource = this.loadDataSource();
    this.dataSource.queryResultCache = undefined;
  }

  findEntity(file: string, exportName: string): EntityClass | undefined {
    const exported = attempt(() => this.project.load(file)[exportName]);
    const entities = this.listEntities();
    const entity = entities.find((each) => each === exported);

    if (entity === undefined || this.dataSource.hasMetadata(entity)) {
      return entity;
    }

    const imported = new Set(this.project.listExports(file));
    const usable = entities.filter((each) => {
      return imported.has(each) || this.dataSource.hasMetadata(each);
    });

    for (const candidates of [entities, usable]) {
      if (!this.dataSource.hasMetadata(entity)) {
        attempt(() => this.buildMetadata(candidates));
      }
    }

    return entity;
  }

  /** Returns the SQL that TypeORM sends first, or `undefined` when it can't build the query. */
  buildSql(entity: EntityClass, calls: BuilderCall[]): string | undefined {
    this.sent.length = 0;
    this.dataSource.createQueryRunner = () => this.createRecorder();

    attempt(() => {
      let receiver: unknown = this.dataSource.getRepository(entity);

      for (const { name, args } of calls) {
        receiver = callMethod(receiver, name, args);
      }
    });

    return this.sent[0];
  }

  private loadDataSource(): DataSource {
    try {
      const exported = Object.values(this.project.load(this.dataSourceFile));
      const dataSource = exported.find(isDataSource);

      if (dataSource === undefined) {
        throw new Error("It doesn't export a DataSource.");
      }

      for (const file of this.listEntityFiles(dataSource)) {
        attempt(() => this.project.load(file));
      }

      return dataSource;
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      const message = `SafeQL could not load the TypeORM data source "${this.dataSourceFile}": ${reason}`;
      throw new Error(message, { cause });
    }
  }

  /** A data source lists its entities as classes, which are loaded with it, or as patterns of files. */
  private listEntityFiles({ options }: DataSource): string[] {
    const folder = path.dirname(this.dataSourceFile);
    const cwd = path.dirname(findUp("package.json", folder) ?? this.dataSourceFile);
    const patterns = Object.values(options.entities ?? {})
      .filter((each) => typeof each === "string")
      .map((pattern) => pattern.replaceAll(path.sep, "/"));

    return globSync(patterns, { cwd, absolute: true });
  }

  private listEntities(): EntityClass[] {
    const { tables } = this.getStorage();
    const exported = new Set(this.project.listExports());
    return tables
      .map(({ target }) => target)
      .filter(isEntityClass)
      .filter((target) => exported.has(target));
  }

  /** Fails when an entity has a relation to one that isn't in the list. */
  private buildMetadata(entities: EntityClass[]): void {
    const { EntityMetadataBuilder } = this.loadTypeorm<MetadataBuilderModule>(
      "typeorm/metadata-builder/EntityMetadataBuilder.js",
    );

    const builder = new EntityMetadataBuilder(this.dataSource, this.getStorage());
    const entityMetadatas = builder.build(entities);

    Object.assign(this.dataSource, {
      entityMetadatas,
      entityMetadatasMap: new Map(entityMetadatas.map((metadata) => [metadata.target, metadata])),
    });
  }

  private getStorage(): MetadataArgsStorage {
    return this.loadTypeorm<typeof typeorm>("typeorm").getMetadataArgsStorage();
  }

  private loadTypeorm<T>(name: string): T {
    return this.project.loadPackage(name, this.dataSourceFile) as T;
  }

  private createRecorder(): QueryRunner {
    const recorder = {
      connection: this.dataSource,
      manager: this.dataSource.manager,
      isTransactionActive: true,
      data: {},
      query: (sql: string) => {
        this.sent.push(sql);
        return new Promise(() => {});
      },
      release: () => Promise.resolve(),
    };

    return recorder as unknown as QueryRunner;
  }
}

function callMethod(receiver: unknown, name: string, args: unknown[]): unknown {
  const method: unknown = Reflect.get(Object(receiver), name);

  if (typeof method !== "function") {
    throw new Error(`${name} is not a method.`);
  }

  const result: unknown = Reflect.apply(method, receiver, args);

  if (result instanceof Promise) {
    result.catch(() => {});
  }

  return result;
}

function attempt<T>(run: () => T): T | undefined {
  try {
    return run();
  } catch {
    return undefined;
  }
}

function isEntityClass(value: unknown): value is EntityClass {
  return typeof value === "function" && value.prototype !== undefined;
}

function isDataSource(value: unknown): value is DataSource {
  return typeof value === "object" && value !== null && "entityMetadatas" in value;
}
