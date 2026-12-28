import { ast, type ResolvedQuery, type ResolveQueryContext } from "@ts-safeql/plugin-utils";
import path from "path";
import type * as ts from "typescript";
import { listBuilderCalls } from "./builder-chain";
import { findUp } from "./project-files";
import { QueryBuilderReader } from "./query-builder-reader";
import { QueryBuilderRuntime } from "./query-builder-runtime";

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
  ];

  private readonly runtimes = new Map<string, QueryBuilderRuntime>();

  constructor(private readonly dataSource: string) {}

  resolve({ unstable_typescript }: ResolveQueryContext): ResolvedQuery | undefined {
    if (unstable_typescript === null) {
      return undefined;
    }

    const { checker, tsNode } = unstable_typescript;
    const chain = listBuilderCalls(tsNode, new ast.TypeScriptSymbolResolver(checker));
    const sql = chain && this.getReader(checker, tsNode.getSourceFile().fileName).readSql(chain);

    if (sql === undefined) {
      return undefined;
    }

    const text = tsNode.getText();

    return {
      kind: "sql",
      text: sql,
      sourcemaps: [
        {
          generated: { start: 0, end: sql.length, text: sql },
          original: { start: 0, end: text.length, text },
        },
      ],
    };
  }

  private getReader(checker: ts.TypeChecker, fileName: string): QueryBuilderReader {
    const packageFile = findUp("package.json", path.dirname(fileName)) ?? fileName;
    const dataSource = path.resolve(path.dirname(packageFile), this.dataSource);
    const runtime = this.runtimes.get(dataSource) ?? new QueryBuilderRuntime(dataSource);
    this.runtimes.set(dataSource, runtime);
    return new QueryBuilderReader(checker, runtime);
  }
}
