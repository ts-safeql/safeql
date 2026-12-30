import { ast, type ResolvedQuery, type ResolveQueryContext } from "@ts-safeql/plugin-utils";
import path from "path";
import type * as ts from "typescript";
import { listCalls } from "./builder-chain";
import { findUp } from "./project-files";
import { QueryBuilderReader } from "./query-builder-reader";
import { QueryBuilderRuntime } from "./query-builder-runtime";

type CurrentReader = {
  checker: ts.TypeChecker;
  dataSource: string;
  reader: QueryBuilderReader | Error;
};

/** Checks the queries of TypeORM's query builder, against the entities and the settings of one data source. */
export class QueryBuilders {
  static readonly TERMINALS = [
    "getMany",
    "getManyAndCount",
    "getOne",
    "getOneOrFail",
    "getRawMany",
    "getRawOne",
    "getRawAndEntities",
    "getCount",
    "getExists",
    "execute",
  ];

  private static readonly runtimes = new Map<string, QueryBuilderRuntime>();
  private current: CurrentReader | undefined;

  constructor(private readonly dataSource: string) {}

  resolve({ unstable_typescript }: ResolveQueryContext): ResolvedQuery | undefined {
    if (unstable_typescript === null) {
      return undefined;
    }

    const { checker, tsNode } = unstable_typescript;
    const chain = listCalls(tsNode, new ast.TypeScriptSymbolResolver(checker), ({ name }) => {
      return name.text === "createQueryBuilder";
    });
    const sql = chain && this.getReader(checker, tsNode.getSourceFile().fileName).readSql(chain);

    if (sql === undefined) {
      return undefined;
    }

    const text = tsNode.getText();
    const generated = { start: 0, end: sql.length, text: sql };
    const original = { start: 0, end: text.length, text };
    return { kind: "sql", text: sql, sourcemaps: [{ generated, original }] };
  }

  /** The type checker is a new one after each edit, which is when an entity can have changed too. */
  private getReader(checker: ts.TypeChecker, fileName: string): QueryBuilderReader {
    const packageFile = findUp("package.json", path.dirname(fileName)) ?? fileName;
    const dataSource = path.resolve(path.dirname(packageFile), this.dataSource);

    if (this.current?.checker !== checker || this.current.dataSource !== dataSource) {
      const reader = this.createReader(checker, dataSource);
      this.current = { checker, dataSource, reader };
    }

    const { reader } = this.current;

    if (reader instanceof Error) {
      throw reader;
    }

    return reader;
  }

  private createReader(checker: ts.TypeChecker, dataSource: string): QueryBuilderReader | Error {
    try {
      return new QueryBuilderReader(checker, this.getRuntime(dataSource));
    } catch (error) {
      return error as Error;
    }
  }

  private getRuntime(dataSource: string): QueryBuilderRuntime {
    const { runtimes } = QueryBuilders;
    const existing = runtimes.get(dataSource);

    if (existing !== undefined && !existing.isOutdated()) {
      return existing;
    }

    existing?.unload();
    runtimes.delete(dataSource);
    const runtime = new QueryBuilderRuntime(dataSource);
    runtimes.set(dataSource, runtime);
    return runtime;
  }
}
