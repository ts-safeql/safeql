import {
  loadSnapshot,
  type EngineOptions,
  type IdentifierCase,
  type RenderOptions,
  type QueryUnit,
  type TsType,
  type UnitOutcome,
} from "@ts-safeql/engine";
import type { CorpusDirectoryHandle } from "./corpus.ts";
import { type ThrowawayDatabaseHandle, ConformanceServerHandle, openPool } from "./db.ts";
import {
  EXPECTED_SERVER_MAJOR,
  ExpectedLineResolver,
  renderOutcomeLines,
  toSingleLine,
} from "./expected-lines.ts";
import { EngineAdapter } from "./engine-adapter.ts";
import { type Group, buildCaseAddress } from "./group-file.ts";
import { type PostgresAnalysisReport, PostgresAnalysisReader } from "./postgres-analysis.ts";
import { type ReferenceReport, ReferenceOriginReader } from "./reference-check.ts";
import { buildInferredColumns } from "./soundness/inferred.ts";
import {
  type StatementPlan,
  type StatementSoundness,
  checkStatements,
  runEmpty,
} from "./soundness/run.ts";

interface OpenCorpusRunParams {
  readonly corpus: CorpusDirectoryHandle;
  readonly url: string;
  readonly env: NodeJS.ProcessEnv;
  readonly update: boolean;
  readonly poolSize: number;
}

export async function openCorpusRun(params: OpenCorpusRunParams): Promise<CorpusRunHandle> {
  const server = ConformanceServerHandle.open(params);

  try {
    const serverVersion = await server.loadServerVersion();
    const run = new CorpusRunHandle({ ...params, server, serverVersion });
    assertExpectedServer(run);
    return run;
  } catch (error) {
    await server.close();
    throw error;
  }
}

interface CorpusRunFields {
  readonly corpus: CorpusDirectoryHandle;
  readonly server: ConformanceServerHandle;
  readonly serverVersion: number;
  readonly update: boolean;
}

interface UncheckedReasonsOptions {
  readonly db: ThrowawayDatabaseHandle;
  readonly units: readonly QueryUnit[];
  readonly outcomes: readonly UnitOutcome[];
}

interface GroupMeasurements {
  readonly outcomes: readonly UnitOutcome[];
  readonly actual: readonly (readonly string[])[];
  readonly unchecked: readonly (string | null)[];
  readonly soundness: readonly StatementSoundness[];
}

export interface StatementResult {
  readonly id: string;
  readonly expected: readonly string[];
  readonly actual: readonly string[];
  readonly expectedUnchecked: string | null;
  readonly unchecked: string | null;
  readonly unknownColumns: readonly string[];
  readonly soundness: StatementSoundness;
  readonly expectedNeverNull: readonly string[];
}

export type GroupResult =
  | {
      readonly groupId: string;
      readonly status: "skipped";
      readonly cause: "server-version" | "missing-extension";
      readonly reason: string;
    }
  | { readonly groupId: string; readonly status: "failed"; readonly problem: string }
  | {
      readonly groupId: string;
      readonly status: "checked";
      readonly statements: readonly StatementResult[];
      readonly references: ReferenceReport;
      readonly analysis: PostgresAnalysisReport;
    };

export class CorpusRunHandle {
  readonly serverMajor: number;
  readonly update: boolean;
  private readonly corpus: CorpusDirectoryHandle;
  private readonly server: ConformanceServerHandle;
  private readonly serverVersion: number;
  private readonly engine = new EngineAdapter();
  private readonly expected: ExpectedLineResolver;

  constructor({ corpus, server, serverVersion, update }: CorpusRunFields) {
    this.corpus = corpus;
    this.server = server;
    this.serverVersion = serverVersion;
    this.serverMajor = Math.floor(serverVersion / 10000);
    this.update = update;
    this.expected = new ExpectedLineResolver(this.serverMajor);
  }

  async checkGroup(group: Group): Promise<GroupResult> {
    const groupId = group.id;
    const { minVersion, maxVersion } = group;
    const isTooOld = minVersion !== null && this.serverVersion < minVersion;
    const isTooNew = maxVersion !== null && this.serverVersion > maxVersion;

    if (isTooOld || isTooNew) {
      return {
        groupId,
        status: "skipped",
        cause: "server-version",
        reason: isTooOld
          ? `needs server_version_num ${minVersion} or later`
          : `needs server_version_num ${maxVersion} or earlier`,
      };
    }

    if (group.cases.length === 0) {
      return { groupId, status: "failed", problem: `${groupId}.sql has no cases` };
    }

    if (!this.update && group.cases.every((entry) => entry.expected.length === 0)) {
      return {
        groupId,
        status: "failed",
        problem: `${groupId}.sql has no expected types; run the suite with -u to write them`,
      };
    }

    try {
      return await this.runStatements(group);
    } catch (error) {
      const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
      return { groupId, status: "failed", problem: message };
    }
  }

  close(): Promise<void> {
    return this.server.close();
  }

  private runStatements(group: Group): Promise<GroupResult> {
    const groupId = group.id;

    return this.server.runWithThrowawayDatabase({
      label: groupId,
      use: async (db) => {
        const setup = await db.runSetup(group.setup);

        switch (setup.kind) {
          case "missing-extension":
            return {
              groupId,
              status: "skipped",
              cause: "missing-extension",
              reason: setup.message,
            };
          case "failed":
            return { groupId, status: "failed", problem: `setup failed: ${setup.message}` };
          case "ready":
            return this.checkGroupInDatabase(group, db);
        }
      },
    });
  }

  private async checkGroupInDatabase(
    group: Group,
    db: ThrowawayDatabaseHandle,
  ): Promise<GroupResult> {
    const units = buildUnits(group);

    const { outcomes } = await this.engine.runUnits(units, {
      url: db.url,
      engine: buildEngineOptions(group.options ?? {}),
      render: buildRenderOptions(group.options ?? {}),
    });

    const actual = outcomes.map(renderOutcomeLines);
    const unchecked = await this.collectUncheckedReasons({ db, units, outcomes });

    const soundness = await this.checkSoundness(
      db,
      units.map((unit, index) => ({
        id: unit.id,
        sql: unit.sql,
        columns: buildInferredColumns(outcomes[index]),
        expectedNeverNull: group.cases[index].neverNull.map((never) => never.column),
      })),
    );

    const snapshot = await loadSnapshot(db.sql);
    const references = await new ReferenceOriginReader(db, snapshot).checkReferences(units);

    const analysis = await new PostgresAnalysisReader(db).checkStatements(
      units.map((unit, index) => ({ id: unit.id, sql: unit.sql, outcome: outcomes[index] })),
    );

    const measured: GroupMeasurements = { outcomes, actual, unchecked, soundness };

    if (this.update) {
      this.writeExpectedGroup(group, measured);
    }

    return {
      groupId: group.id,
      status: "checked",
      references,
      analysis,
      statements: this.buildStatementResults(group, measured),
    };
  }

  private buildStatementResults(
    group: Group,
    { outcomes, actual, unchecked, soundness }: GroupMeasurements,
  ): StatementResult[] {
    return group.cases.map((entry, index) => {
      return {
        id: buildCaseAddress(group, entry),
        expected: this.update ? actual[index] : this.expected.resolveExpected(entry),
        actual: actual[index],
        expectedUnchecked: this.update ? unchecked[index] : this.expected.resolveUnchecked(entry),
        unchecked: unchecked[index],
        unknownColumns: listUnknownColumns(outcomes[index]),
        soundness: soundness[index],
        expectedNeverNull: entry.neverNull.map((never) => never.column),
      };
    });
  }

  private async collectUncheckedReasons({
    db,
    units,
    outcomes,
  }: UncheckedReasonsOptions): Promise<(string | null)[]> {
    const reasons: (string | null)[] = [];

    for (const [index, unit] of units.entries()) {
      reasons.push(hasDiagnostics(outcomes[index]) ? null : await this.runOnEmpty(db, unit.sql));
    }

    return reasons;
  }

  private async runOnEmpty(db: ThrowawayDatabaseHandle, statement: string): Promise<string | null> {
    const outcome = await runEmpty({ db, statement });
    return outcome.ran ? null : toSingleLine(outcome.reason);
  }

  private writeExpectedGroup(group: Group, { actual, unchecked }: GroupMeasurements): void {
    this.corpus.writeGroup({
      ...group,
      cases: group.cases.map((entry, index) => ({
        ...entry,
        expected: actual[index],
        unchecked: unchecked[index],
      })),
    });
  }

  private async checkSoundness(
    db: ThrowawayDatabaseHandle,
    plans: readonly StatementPlan[],
  ): Promise<StatementSoundness[]> {
    const clientAfterSetup = openPool(db.url, 1);

    try {
      await clientAfterSetup`select 1`;
      return await checkStatements({ db, plans, parsers: clientAfterSetup.options.parsers });
    } finally {
      await clientAfterSetup.end();
    }
  }
}

function assertExpectedServer({ update, serverMajor }: CorpusRunHandle): void {
  if (update && serverMajor !== EXPECTED_SERVER_MAJOR) {
    throw new Error(
      `expected types are written on PostgreSQL ${EXPECTED_SERVER_MAJOR}; on ${serverMajor}, write the differing lines by hand as "--> [pg${serverMajor}] <type>"`,
    );
  }
}

interface GroupOptions {
  readonly overrides?: Partial<RenderOptions["overrides"]>;
  readonly fieldTransform?: IdentifierCase;
  readonly arrayElements?: EngineOptions["arrayElements"];
  readonly checkUnions?: boolean;
}

function buildEngineOptions(options: GroupOptions): EngineOptions {
  return {
    arrayElements: options.arrayElements ?? "assume-non-null",
    checkUnions: options.checkUnions ?? false,
  };
}

function buildRenderOptions(options: GroupOptions): RenderOptions {
  return {
    fieldTransform: options.fieldTransform ?? null,
    overrides: { types: options.overrides?.types ?? {}, columns: options.overrides?.columns ?? {} },
  };
}

function buildUnits(group: Group): QueryUnit[] {
  return group.cases.map((entry) => ({
    id: buildCaseAddress(group, entry),
    sql: entry.sql,
    params: [],
    sourcemaps: [],
  }));
}

function isUnknownColumn(type: TsType): boolean {
  if (type.kind === "type") {
    return type.value === "unknown";
  }

  return type.kind === "union" && type.value.some(isUnknownColumn);
}

function hasDiagnostics(outcome: UnitOutcome): boolean {
  return outcome.kind === "diagnostics" || outcome.analysis.diagnostics.length > 0;
}

function listUnknownColumns(outcome: UnitOutcome): string[] {
  if (outcome.kind !== "ok") {
    return [];
  }

  return (outcome.rendered.output?.value ?? [])
    .filter(([, type]) => isUnknownColumn(type))
    .map(([name]) => name);
}
