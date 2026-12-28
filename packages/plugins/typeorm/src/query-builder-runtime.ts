import fs from "fs";
import path from "path";
import { globSync } from "tinyglobby";
import type { DataSource, EntityMetadata, QueryRunner } from "typeorm";
import type * as typeorm from "typeorm";
import type { ColumnMetadata } from "typeorm/metadata/ColumnMetadata.js";
import type { EmbeddedMetadata } from "typeorm/metadata/EmbeddedMetadata.js";
import type { RelationMetadata } from "typeorm/metadata/RelationMetadata.js";
import type { Alias } from "typeorm/query-builder/Alias.js";
import { findUp, ProjectFiles } from "./project-files";

export type EntityClass = new () => object;

export type BuilderCall = { name: string; args: unknown[] };

export const EVERY_COLUMN = Symbol("a row with every column");
export const PLACEHOLDER = 1;
const CONDITION_METHODS = ["where", "andWhere", "orWhere"];
const ENTITY_FILE = /(?<!\.d)\.[cm]?[jt]s$/;
const BUILT_FILE = /\.[cm]?js$/;

type ExpressionMap = { mainAlias?: Alias; valuesSet?: unknown };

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
  private readonly entityFiles: string[];
  private readonly listed: Set<unknown>;
  private readonly loadedAt = Date.now();
  private readonly sent: string[] = [];

  constructor(private readonly dataSourceFile: string) {
    this.project = new ProjectFiles(path.dirname(dataSourceFile));
    this.dataSource = this.loadDataSource();
    this.entityFiles = this.listEntityFiles();
    this.listed = new Set([
      ...Object.values(this.dataSource.options.entities ?? {}).filter(isEntityClass),
      ...this.entityFiles.flatMap((file) => this.loadEntityFile(file)),
    ]);
    attempt(() => this.buildMetadata(this.listEntities()));
    this.dataSource.queryResultCache = undefined;
  }

  /** Returns whether a file was added, changed, or dropped to load another package. */
  isOutdated(): boolean {
    const loaded = this.project.listLoaded();

    return (
      !loaded.includes(this.dataSourceFile) ||
      this.listEntityFiles().join() !== this.entityFiles.join() ||
      loaded.some((file) => {
        const stats = fs.statSync(file, { throwIfNoEntry: false });
        return stats === undefined || stats.mtimeMs > this.loadedAt;
      })
    );
  }

  unload(): void {
    this.project.unload();
  }

  findEntity(file: string, exportName: string): EntityClass | undefined {
    const exported = attempt(() => this.project.load(file)[exportName]);
    const entities = this.listEntities();
    const entity = entities.find((each) => each === exported);

    if (entity === undefined || !this.isListed(entity)) {
      return undefined;
    }

    if (this.dataSource.hasMetadata(entity)) {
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

  callFunction(name: string, args: unknown[]): unknown {
    return callMethod(this.loadTypeorm("typeorm"), name, args);
  }

  /** Returns the SQL that TypeORM sends first, or `undefined` when it can't build the query. */
  buildSql(entity: EntityClass | undefined, calls: BuilderCall[]): string | undefined {
    this.sent.length = 0;
    this.dataSource.createQueryRunner = () => this.createRecorder();

    attempt(() => {
      let receiver: unknown = entity ? this.dataSource.getRepository(entity) : this.dataSource;

      for (const { name, args } of calls) {
        if (name === "execute") {
          fillRows(receiver);
        } else if (CONDITION_METHODS.includes(name)) {
          fillObjects(args[0], getExpressionMap(receiver).mainAlias);
        }

        receiver = callMethod(sendAtOnce(receiver), name, args);
      }
    });

    return this.sent[0];
  }

  private loadDataSource(): DataSource {
    const dataSource = Object.values(this.loadFile(this.dataSourceFile)).find(isDataSource);

    if (dataSource === undefined) {
      throw new Error(`SafeQL found no TypeORM data source in "${this.dataSourceFile}".`);
    }

    return dataSource;
  }

  private loadFile(file: string): Record<string, unknown> {
    try {
      return this.project.load(file);
    } catch (cause) {
      this.unload();
      const reason = cause instanceof Error ? cause.message : String(cause);
      throw new Error(`SafeQL could not load the TypeORM file "${file}": ${reason}`, { cause });
    }
  }

  /** A data source lists its entities as classes, which are loaded with it, or as patterns of files. */
  private listEntityFiles(): string[] {
    const cwd = path.dirname(findUp("package.json", this.dataSourceFile) ?? this.dataSourceFile);
    const patterns = Object.values(this.dataSource.options.entities ?? {})
      .filter((each) => typeof each === "string")
      .map((pattern) => pattern.replaceAll(path.sep, "/"));

    return globSync(patterns, { cwd, absolute: true }).filter((file) => ENTITY_FILE.test(file));
  }

  /** The name stands for the class of a built file, since a query can import its source instead. */
  private loadEntityFile(file: string): unknown[] {
    const entities = Object.values(this.loadFile(file)).filter(isEntityClass);
    return BUILT_FILE.test(file) ? entities.flatMap((each) => [each, each.name]) : entities;
  }

  /** An entity that the data source leaves out belongs to another one, unless it lists none at all. */
  private isListed(entity: EntityClass): boolean {
    return this.listed.size === 0 || this.listed.has(entity) || this.listed.has(entity.name);
  }

  private listEntities(): EntityClass[] {
    const { tables } = this.getStorage();
    const exported = new Set(this.project.listExports());

    return tables.flatMap(({ target }) => {
      return isEntityClass(target) && exported.has(target) ? [target] : [];
    });
  }

  /** Fails when an entity has a relation to one that isn't in the list. */
  private buildMetadata(entities: EntityClass[]): void {
    const { EntityMetadataBuilder } = this.loadTypeorm<MetadataBuilderModule>(
      "typeorm/metadata-builder/EntityMetadataBuilder.js",
    );

    const builder = new EntityMetadataBuilder(this.dataSource, this.getStorage());
    const entityMetadatas = builder.build(entities);

    for (const column of entityMetadatas.flatMap(({ columns }) => columns)) {
      column.transformer = undefined;
    }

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

function getExpressionMap(builder: unknown): ExpressionMap {
  return (builder as { expressionMap: ExpressionMap }).expressionMap;
}

/** Fills the rows of a write. Fails for an unknown row without an entity. */
function fillRows(builder: unknown): void {
  const expressionMap = getExpressionMap(builder);
  const { mainAlias, valuesSet } = expressionMap;

  if (valuesSet === EVERY_COLUMN) {
    const row = {};
    fillColumns(row, mainAlias?.metadata.columns ?? []);
    expressionMap.valuesSet = row;
  } else {
    fillObjects(valuesSet, mainAlias);
  }
}

/** Fills the objects that a row or a condition takes from a variable, or those of each in a list. */
function fillObjects(rows: unknown, alias: Alias | undefined): void {
  for (const row of [rows].flat()) {
    if (row instanceof Object && alias?.hasMetadata) {
      fillEmbedded(row, row, alias.metadata.embeddeds);
      fillRelated(row, alias.metadata.relations);
    }
  }
}

/** Fills the embedded objects of a row, or of one of its embedded objects. */
function fillEmbedded(row: object, owner: object, embeddeds: EmbeddedMetadata[]): void {
  for (const embedded of embeddeds) {
    const value: unknown = Reflect.get(owner, embedded.propertyName);

    if (value === PLACEHOLDER) {
      Reflect.set(owner, embedded.propertyName, {});
      const columns = embedded.entityMetadata.columns.filter(({ embeddedMetadata }) => {
        return embeddedMetadata?.embeddedMetadataTree.includes(embedded);
      });
      fillColumns(row, columns);
    } else if (value instanceof Object) {
      fillEmbedded(row, value, embedded.embeddeds);
    }
  }
}

/** Fills the ids of the related entities of a row. */
function fillRelated(row: object, relations: RelationMetadata[]): void {
  for (const relation of relations) {
    if (relation.getEntityValue(row) === PLACEHOLDER) {
      const related = {};
      relation.joinColumns.forEach(({ referencedColumn }) => {
        referencedColumn?.setEntityValue(related, PLACEHOLDER);
      });
      relation.setEntityValue(row, related);
    }
  }
}

/** Leaves out the columns that PostgreSQL fills. */
function fillColumns(row: object, columns: ColumnMetadata[]): void {
  columns
    .filter(({ isGenerated, asExpression }) => !isGenerated && !asExpression)
    .forEach((column) => column.setEntityValue(row, PLACEHOLDER));
}

/** TypeORM runs entity listeners before it sends a write, unless they are off. */
function sendAtOnce(builder: unknown): unknown {
  const canHaveListeners = "callListeners" in Object(builder);
  return canHaveListeners ? callMethod(builder, "callListeners", [false]) : builder;
}

function callMethod(receiver: unknown, name: string, args: unknown[]): unknown {
  const method = Reflect.get(Object(receiver), name) as () => unknown;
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
