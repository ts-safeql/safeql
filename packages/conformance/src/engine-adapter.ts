import { hasSqlDetails, loadModule, parseSync } from "libpg-query";
import {
  runBatch,
  connectDatabaseHost,
  createEngine,
  ResultCache,
  type PostgresDatabaseHost,
  type Engine,
  type EngineOptions,
  type ParseOutcome,
  type Parser,
  type QueryUnit,
  type RenderOptions,
  type UnitOutcome,
} from "@ts-safeql/engine";
import { describeError } from "@ts-safeql/shared";

interface RunUnitsOptions {
  readonly url: URL;
  readonly engine: EngineOptions;
  readonly render: RenderOptions;
}

interface RunUnitsResult {
  readonly outcomes: readonly UnitOutcome[];
}

export class EngineAdapter {
  private readonly engine: Engine;
  private readonly cache: ResultCache;

  constructor() {
    this.engine = createEngine(libpgQueryParser);
    this.cache = new ResultCache();
  }

  async runUnits(units: readonly QueryUnit[], options: RunUnitsOptions): Promise<RunUnitsResult> {
    await loadModule();
    const host = openHost(options);

    try {
      const outcomes = await runBatch({
        engine: this.engine,
        host,
        cache: this.cache,
        units,
        options: options.engine,
        renderOptions: options.render,
      });

      return { outcomes };
    } finally {
      await host.close();
    }
  }
}

const libpgQueryParser: Parser = {
  parse(sql) {
    try {
      return { ok: true, tree: parseSync(sql) };
    } catch (error) {
      return parseFailure(error);
    }
  },
};

function parseFailure(error: unknown): ParseOutcome {
  const cursor = hasSqlDetails(error) ? error.sqlDetails?.cursorPosition : undefined;
  const position = cursor === undefined ? null : cursor + 1;
  return { ok: false, error: { message: describeError(error), code: null, position, hint: null } };
}

function openHost(options: RunUnitsOptions): PostgresDatabaseHost {
  return connectDatabaseHost({
    databaseUrl: options.url.toString(),
    checkUnions: options.engine.checkUnions,
    poolSize: 2,
  });
}
