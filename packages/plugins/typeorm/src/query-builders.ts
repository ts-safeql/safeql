import {
  ast,
  typescript,
  type ResolvedQuery,
  type ResolveQueryContext,
} from "@ts-safeql/plugin-utils";
import path from "path";
import type * as ts from "typescript";
import { listCalls, type MethodCall } from "./builder-chain";
import { findUp } from "./project-files";
import { QueryBuilderReader } from "./query-builder-reader";
import { CONDITION_METHODS, QueryBuilderRuntime } from "./query-builder-runtime";
import type { QueryVersion } from "./query-versions";

type CurrentReader = {
  checker: ts.TypeChecker;
  dataSource: string;
  reader: QueryBuilderReader | Error;
};

/** Checks the queries of TypeORM's query builder, against the entities and the settings of one data source. */
export class QueryBuilders {
  private static readonly TERMINALS = [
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

  static readonly METHODS = [...QueryBuilders.TERMINALS, ...CONDITION_METHODS];

  private static readonly runtimes = new Map<string, QueryBuilderRuntime>();
  private current: CurrentReader | undefined;

  constructor(private readonly dataSource: string) {}

  resolve({ unstable_typescript }: ResolveQueryContext): ResolvedQuery | undefined {
    if (unstable_typescript === null) {
      return undefined;
    }

    const { checker, tsNode } = unstable_typescript;
    const isPart = CONDITION_METHODS.includes(getMethodName(tsNode));
    const versions = isPart
      ? this.listConditions(tsNode, checker)
      : this.listQueries(tsNode, checker);

    if (versions === undefined) {
      return undefined;
    }

    const source = tsNode.getText();
    const original = { start: 0, end: source.length, text: source };

    const [version, ...otherVersions] = versions.map(({ text, choices }) => {
      return {
        text,
        choices,
        sourcemaps: [{ generated: { start: 0, end: text.length, text }, original }],
      };
    });

    return { kind: "sql", ...version, otherVersions, isPart };
  }

  private listQueries(node: ts.Node, checker: ts.TypeChecker): QueryVersion[] | undefined {
    const chain = listCalls(node, new ast.TypeScriptSymbolResolver(checker), startsQuery);
    const reader = chain && this.findReader(checker, node.getSourceFile().fileName);

    if (reader instanceof Error) {
      throw reader;
    }

    return chain && reader?.listQueries(chain);
  }

  /** A package that only shares conditions can be without a data source, so that isn't an error here. */
  private listConditions(node: ts.Node, checker: ts.TypeChecker): QueryVersion[] | undefined {
    const symbols = new ast.TypeScriptSymbolResolver(checker);

    if (listCalls(node, symbols, startsQuery) && this.isInWholeQuery(node)) {
      return undefined;
    }

    const [call] = listCalls(node, symbols, () => true) ?? [];
    const reader = call && this.findReader(checker, node.getSourceFile().fileName);
    return reader instanceof QueryBuilderReader ? reader.listConditions(call) : undefined;
  }

  /** Returns whether the chain goes on to a call that runs the query, where all of it is checked. */
  private isInWholeQuery(node: ts.Node): boolean {
    const access = node.parent;

    if (!typescript.isPropertyAccessExpression(access) || access.expression !== node) {
      return false;
    }

    return (
      QueryBuilders.TERMINALS.includes(getMethodName(access.parent)) ||
      this.isInWholeQuery(access.parent)
    );
  }

  /** The type checker is a new one after each edit, which is when an entity can have changed too. */
  private findReader(checker: ts.TypeChecker, fileName: string): QueryBuilderReader | Error {
    const packageFile = findUp("package.json", path.dirname(fileName)) ?? fileName;
    const dataSource = path.resolve(path.dirname(packageFile), this.dataSource);

    if (this.current?.checker !== checker || this.current.dataSource !== dataSource) {
      const reader = this.createReader(checker, dataSource);
      this.current = { checker, dataSource, reader };
    }

    return this.current.reader;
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

function startsQuery({ name }: MethodCall): boolean {
  return name.text === "createQueryBuilder";
}

function getMethodName(node: ts.Node): string {
  return typescript.isCallExpression(node) && typescript.isPropertyAccessExpression(node.expression)
    ? node.expression.name.text
    : "";
}
