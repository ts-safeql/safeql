import {
  type EngineOptions,
  type IdentifierCase,
  type RenderOptions,
  type QueryUnit,
  type TsType,
  type UnitOutcome,
} from "@ts-safeql/engine";
import type { CorpusDirectoryHandle } from "./corpus.ts";
import { type ThrowawayDatabaseHandle, ConformanceServerHandle } from "./db.ts";
import {
  EXPECTED_SERVER_MAJOR,
  ExpectedLineResolver,
  renderOutcomeLines,
} from "./expected-lines.ts";
import { EngineAdapter } from "./engine-adapter.ts";
import { type Group, buildCaseAddress } from "./group-file.ts";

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

interface GroupMeasurements {
  readonly outcomes: readonly UnitOutcome[];
  readonly actual: readonly (readonly string[])[];
}

export interface StatementResult {
  readonly id: string;
  readonly expected: readonly string[];
  readonly actual: readonly string[];
  readonly unknownColumns: readonly string[];
}

export type GroupResult =
  | { readonly groupId: string; readonly status: "skipped"; readonly reason: string }
  | { readonly groupId: string; readonly status: "failed"; readonly problem: string }
  | {
      readonly groupId: string;
      readonly status: "checked";
      readonly statements: readonly StatementResult[];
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
    const minVersion = group.minVersion ?? 0;

    if (this.serverVersion < minVersion) {
      return { groupId, status: "skipped", reason: `needs server_version_num ${minVersion}` };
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
            return { groupId, status: "skipped", reason: setup.message };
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
    const measured: GroupMeasurements = { outcomes, actual };

    if (this.update) {
      this.writeExpectedGroup(group, measured);
    }

    return {
      groupId: group.id,
      status: "checked",
      statements: this.buildStatementResults(group, measured),
    };
  }

  private buildStatementResults(
    group: Group,
    { outcomes, actual }: GroupMeasurements,
  ): StatementResult[] {
    return group.cases.map((entry, index) => {
      return {
        id: buildCaseAddress(group, entry),
        expected: this.update ? actual[index] : this.expected.resolveExpected(entry),
        actual: actual[index],
        unknownColumns: listUnknownColumns(outcomes[index]),
      };
    });
  }

  private writeExpectedGroup(group: Group, { actual }: GroupMeasurements): void {
    this.corpus.writeGroup({
      ...group,
      cases: group.cases.map((entry, index) => ({
        ...entry,
        expected: actual[index],
      })),
    });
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

function listUnknownColumns(outcome: UnitOutcome): string[] {
  if (outcome.kind !== "ok") {
    return [];
  }

  return (outcome.rendered.output?.value ?? [])
    .filter(([, type]) => isUnknownColumn(type))
    .map(([name]) => name);
}
