import fs from "fs";
import path from "path";
import { globSync } from "tinyglobby";
import type { Brackets, DataSource, EntityMetadata, EntitySchema, QueryRunner } from "typeorm";
import type * as typeorm from "typeorm";
import type { ColumnMetadata } from "typeorm/metadata/ColumnMetadata.js";
import type { EmbeddedMetadata } from "typeorm/metadata/EmbeddedMetadata.js";
import type { RelationMetadata } from "typeorm/metadata/RelationMetadata.js";
import type { Alias } from "typeorm/query-builder/Alias.js";
import { findUp, ProjectFiles } from "./project-files";

type EntityClass = new () => object;

export type Entity = EntityClass | EntitySchema;

export type BuilderCall = { name: string; args: unknown[] };

export const EVERY_COLUMN = Symbol("a row with every column");
export const PLACEHOLDER = 1;
export const CONDITION_METHODS = ["where", "andWhere", "orWhere"];
const ENTITY_FILE = /(?<!\.d)\.[cm]?[jt]s$/;

type ExpressionMap = { aliases: Alias[]; mainAlias?: Alias; valuesSet?: unknown };

type MetadataArgsStorage = ReturnType<typeof typeorm.getMetadataArgsStorage>;

type MetadataBuilderModule = {
  EntityMetadataBuilder: new (
    dataSource: DataSource,
    storage: MetadataArgsStorage,
  ) => { build(entities?: EntityClass[]): EntityMetadata[] };
};

type SchemaTransformerModule = {
  EntitySchemaTransformer: new () => {
    transform(schemas: EntitySchema[]): MetadataArgsStorage;
  };
};

/** Builds queries with the project's own TypeORM, data source and entities, without a database. */
export class QueryBuilderRuntime {
  private readonly project: ProjectFiles;
  private readonly dataSource: DataSource;
  private readonly entityFiles: string[];
  private readonly listed: Entity[];
  private readonly loadedAt = Date.now();
  private readonly sent: string[] = [];

  constructor(private readonly dataSourceFile: string) {
    this.project = new ProjectFiles(path.dirname(dataSourceFile), dataSourceFile);
    this.dataSource = this.loadDataSource();
    this.entityFiles = this.listEntityFiles();
    this.listed = this.listListed();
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

  findEntity(file: string, exportName: string): Entity | undefined {
    const exported = attempt(() => this.project.load(file)[exportName]);
    const schema = isSchema(exported)
      ? this.listSchemas().find((each) => each === exported || this.isCopy(each, exported))
      : undefined;
    const target = schema ? getTarget(schema) : exported;
    const entities = this.listEntities();
    const entity = entities.find((each) => each === target);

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

  callFunction(name: string, args: unknown[]): unknown {
    return callMethod(this.loadTypeorm("typeorm"), name, args);
  }

  /** Creates `Brackets` or `NotBrackets`, which TypeORM fills with the conditions that `addConditions` adds. */
  createBrackets(name: string, addConditions: (builder: unknown) => void): unknown {
    const brackets = Reflect.get(this.loadTypeorm<object>("typeorm"), name) as typeof Brackets;
    return new brackets(addConditions);
  }

  /** Returns the SQL that TypeORM sends first, or `undefined` when it can't build the query. */
  buildSql(entity: Entity | undefined, calls: BuilderCall[]): string | undefined {
    this.sent.length = 0;
    this.dataSource.createQueryRunner = () => this.createRecorder();

    attempt(() => {
      this.run(entity ? this.dataSource.getRepository(entity) : this.dataSource, calls);
    });

    return this.sent[0];
  }

  /** Makes the calls on a builder. Fails when one of them reads an entity that isn't listed. */
  run(builder: unknown, calls: BuilderCall[]): unknown {
    let receiver = builder;

    for (const { name, args } of calls) {
      if (!this.hasOnlyListed(receiver)) {
        throw new Error("The query reads an entity of another data source.");
      }

      if (name === "execute") {
        fillRows(receiver);
      } else if (CONDITION_METHODS.includes(name)) {
        fillObjects(args[0], getExpressionMap(receiver).mainAlias);
      }

      receiver = callMethod(sendAtOnce(receiver), name, args);
    }

    return receiver;
  }

  getAlias(builder: unknown): string {
    return (builder as { alias: string }).alias;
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

  /** A data source lists its entities themselves, which are loaded with it, or patterns of files. */
  private listEntityFiles(): string[] {
    const cwd = path.dirname(findUp("package.json", this.dataSourceFile) ?? this.dataSourceFile);
    const patterns = Object.values(this.dataSource.options.entities ?? {})
      .filter((each) => typeof each === "string")
      .map((pattern) => pattern.replaceAll(path.sep, "/"));

    return globSync(patterns, { cwd, absolute: true }).filter((file) => ENTITY_FILE.test(file));
  }

  private listListed(): Entity[] {
    const files = this.entityFiles.flatMap((file) => Object.values(this.loadFile(file)).flat());
    const entities: unknown[] = Object.values(this.dataSource.options.entities ?? {});
    return [...entities, ...files].filter((each) => isEntityClass(each) || isSchema(each));
  }

  /** An entity that the data source leaves out belongs to another one, unless it lists none at all. */
  private hasOnlyListed(builder: unknown): boolean {
    const { aliases = [] } = Object(getExpressionMap(builder)) as Partial<ExpressionMap>;

    return aliases
      .flatMap((alias) => (alias.hasMetadata ? alias.metadata.target : []))
      .filter(isEntityClass)
      .every((entity) => this.isListed(entity));
  }

  private isListed(entity: EntityClass): boolean {
    return (
      this.listed.length === 0 ||
      this.listed.some((each) => getTarget(each) === entity || this.isCopy(each, entity))
    );
  }

  /** A query can import the source of an entity that is listed as a built file, or the other way around. */
  private isCopy(listed: Entity, entity: Entity): boolean {
    if (getName(listed) !== getName(entity) || this.getTable(listed) !== this.getTable(entity)) {
      return false;
    }

    const built = this.project.listBuiltExports();
    return built.includes(listed) !== built.includes(entity);
  }

  private getTable(entity: Entity): string | undefined {
    return isSchema(entity)
      ? entity.options.tableName
      : this.getStorage().tables.find(({ target }) => target === entity)?.name;
  }

  private listEntities(): Entity[] {
    const { tables } = this.getStorage();
    const exported = new Set(this.project.listExports());

    const classes = tables.flatMap(({ target }) => {
      return isEntityClass(target) && exported.has(target) ? [target] : [];
    });

    return [...classes, ...this.listSchemas().map(getTarget)];
  }

  /** TypeORM finds a schema by its name, so one that another data source lists could be mistaken for it. */
  private listSchemas(): EntitySchema[] {
    const entities = this.listed.length > 0 ? this.listed : this.project.listExports();
    return [...new Set(entities.filter(isSchema))];
  }

  /** Fails when an entity has a relation to one that isn't in the list. */
  private buildMetadata(entities: Entity[]): void {
    const { EntityMetadataBuilder } = this.loadTypeorm<MetadataBuilderModule>(
      "typeorm/metadata-builder/EntityMetadataBuilder.js",
    );
    const { EntitySchemaTransformer } = this.loadTypeorm<SchemaTransformerModule>(
      "typeorm/entity-schema/EntitySchemaTransformer.js",
    );

    const schemas = this.listSchemas().filter((schema) => entities.includes(getTarget(schema)));
    const schemaStorage = new EntitySchemaTransformer().transform(schemas);

    const entityMetadatas = [
      ...new EntityMetadataBuilder(this.dataSource, this.getStorage()).build(
        entities.filter(isEntityClass),
      ),
      ...new EntityMetadataBuilder(this.dataSource, schemaStorage).build(),
    ];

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

function isSchema(value: unknown): value is EntitySchema {
  const key = "@instanceof";
  return (
    value instanceof Object &&
    key in value &&
    Reflect.get(value, key) === Symbol.for("EntitySchema")
  );
}

function getName(entity: Entity): string {
  return isSchema(entity) ? entity.options.name : entity.name;
}

/** Returns the class that a schema describes, if it has one. */
function getTarget(entity: Entity): Entity {
  const target = isSchema(entity) ? entity.options.target : undefined;
  return isEntityClass(target) ? target : entity;
}

function isDataSource(value: unknown): value is DataSource {
  return typeof value === "object" && value !== null && "entityMetadatas" in value;
}
