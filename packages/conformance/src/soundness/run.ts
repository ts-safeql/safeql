import { parse, scan } from "libpg-query";
import type postgres from "postgres";
import {
  type ReservedSessionHandle,
  type ThrowawayDatabaseHandle,
  STATEMENT_TIMEOUT_MS,
  describeServerError,
} from "../db.ts";
import { SEED_STATES, type SeedState, SeedDataProvisioner } from "../seed/seed.ts";
import { type Cell, type CheckId, FAILING_CHECKS, checkCell } from "./check.ts";
import { type InferredColumn, hasNullMember } from "./inferred.ts";
import { type TextArray, parseTextArray } from "./text-array.ts";
import { MUTATIONS, type Mutation, buildMutantColumns } from "./mutants.ts";
import {
  type BoundParam,
  buildAssignments,
  buildFirstAssignment,
  buildBoundParams,
} from "./params.ts";

export interface StatementPlan {
  readonly id: string;
  readonly sql: string;
  readonly columns: readonly InferredColumn[];
  readonly expectedNeverNull: readonly string[];
}

interface Finding {
  readonly check: CheckId;
  readonly example: string;
}

export interface StatementSoundness {
  readonly id: string;
  readonly ran: number;
  readonly findings: readonly Finding[];
  readonly neverNull: readonly string[];
  readonly uncaughtMutations: readonly Mutation[];
}

type Parsers = Readonly<Record<number, (value: string) => unknown>>;

type CheckStatementsOptions = {
  db: ThrowawayDatabaseHandle;
  plans: readonly StatementPlan[];
  parsers: Parsers;
};

type RunState = "empty" | SeedState;

interface Prepared {
  readonly plan: StatementPlan;
  readonly report: StatementReportBuilder;
  readonly params: readonly BoundParam[] | undefined;
}

export async function checkStatements({
  db,
  plans,
  parsers,
}: CheckStatementsOptions): Promise<StatementSoundness[]> {
  const statements = await db.runInRolledBackTransaction(async (session) => {
    const prepared: Prepared[] = [];

    for (const plan of plans) {
      prepared.push({
        plan,
        report: new StatementReportBuilder(plan),
        params: await buildPlanParams(session, plan),
      });
    }

    return prepared;
  });

  const states: RunState[] = ["empty", ...SEED_STATES];
  for (const state of states) await runState({ db, state, statements, parsers });
  return statements.map((statement) => statement.report.build());
}

export function findViolation(statement: StatementSoundness): Finding | undefined {
  return statement.findings.find((finding) => FAILING_CHECKS.includes(finding.check));
}

type EmptyRunOutcome = { readonly ran: true } | { readonly ran: false; readonly reason: string };

interface RunEmptyOptions {
  readonly db: ThrowawayDatabaseHandle;
  readonly statement: string;
  readonly timeoutMs?: number;
}

export async function runEmpty({
  db,
  statement,
  timeoutMs = STATEMENT_TIMEOUT_MS,
}: RunEmptyOptions): Promise<EmptyRunOutcome> {
  const controlsTransaction = await isTransactionControl(statement);

  if (controlsTransaction) {
    return { ran: false, reason: "not run: it controls the transaction" };
  }

  return db.runInRolledBackTransaction(async (session) => {
    try {
      const described = await session.connection.unsafe(statement).describe();
      const params = await buildBoundParams({ session, oids: described.types });
      const literals = params === undefined ? [] : buildFirstAssignment(params);
      const text = await toLiteralStatement(statement, literals);

      await session.connection.unsafe(`set local statement_timeout = ${timeoutMs}`);
      await session.connection.unsafe(text);
      return { ran: true };
    } catch (error) {
      return { ran: false, reason: `runtime error: ${describeServerError(error)}` };
    }
  });
}

async function buildPlanParams(
  session: ReservedSessionHandle,
  plan: StatementPlan,
): Promise<BoundParam[] | undefined> {
  const controlsTransaction = await isTransactionControl(plan.sql);

  if (controlsTransaction) {
    return undefined;
  }

  try {
    return await session.runInRolledBackSavepoint(async () => {
      const described = await session.connection.unsafe(plan.sql).describe();
      return buildBoundParams({ session, oids: described.types });
    });
  } catch {
    return undefined;
  }
}

type RunStateOptions = {
  db: ThrowawayDatabaseHandle;
  state: RunState;
  statements: readonly Prepared[];
  parsers: Parsers;
};

async function runState({ db, state, statements, parsers }: RunStateOptions): Promise<void> {
  await db.runInRolledBackTransaction(async (session) => {
    if (state !== "empty") {
      await session.connection.unsafe(`set local statement_timeout = ${SEEDING_TIMEOUT_MS}`);
      await new SeedDataProvisioner(session, state).seed();
    }

    await session.connection.unsafe(`set local statement_timeout = ${SOUNDNESS_TIMEOUT_MS}`);

    const runner = new SoundnessStateRunner({
      session,
      state,
      arrays: await loadArrayTypes(session),
      parsers,
    });

    await runner.runStatements(statements);
  });
}

const SEEDING_TIMEOUT_MS = 60_000;
const SOUNDNESS_TIMEOUT_MS = 1000;

interface ArrayType {
  readonly oid: number;
  readonly delimiter: string;
  readonly element: number;
}

interface SoundnessStateFields {
  readonly session: ReservedSessionHandle;
  readonly state: RunState;
  readonly arrays: ReadonlyMap<number, ArrayType>;
  readonly parsers: Parsers;
}

type RawRows = postgres.RawRowList<postgres.Row[]>;

type CheckRowsOptions = {
  prepared: Prepared;
  rows: RawRows;
  values: readonly string[];
};

class SoundnessStateRunner {
  private readonly session: ReservedSessionHandle;
  private readonly state: RunState;
  private readonly arrays: ReadonlyMap<number, ArrayType>;
  private readonly parsers: Parsers;

  constructor({ session, state, arrays, parsers }: SoundnessStateFields) {
    this.session = session;
    this.state = state;
    this.arrays = arrays;
    this.parsers = parsers;
  }

  async runStatements(statements: readonly Prepared[]): Promise<void> {
    for (const prepared of statements) {
      const { params } = prepared;

      if (params === undefined) {
        continue;
      }

      for (const values of buildAssignments(params)) await this.runAssignment(prepared, values);
    }
  }

  private async runAssignment(prepared: Prepared, values: readonly string[]): Promise<void> {
    const text = await toLiteralStatement(prepared.plan.sql, values);
    const rows = await this.readRows(text);

    if (rows !== undefined) {
      prepared.report.ran += 1;
      this.checkRows({ prepared, rows, values });
    }
  }

  private async readRows(text: string): Promise<RawRows | undefined> {
    try {
      return await this.session.runInRolledBackSavepoint(() => {
        return this.session.connection.unsafe(text).simple().raw();
      });
    } catch {
      return undefined;
    }
  }

  private checkRows({ prepared, rows, values }: CheckRowsOptions): void {
    const described = rows.columns ?? [];
    const shownValues = `in the ${this.state} state with (${values.join(", ")})`;

    for (const row of rows) {
      for (const [index, column] of prepared.plan.columns.entries()) {
        const result = described[index];
        const raw = row[index];
        const text = raw === null || raw === undefined ? null : raw.toString("utf8");

        if (isNullValue(column, text)) {
          prepared.report.recordNull(index);
        }

        const cell: Cell = {
          text,
          decoded: this.decode(result?.type, text),
          delimiter: (result && this.arrays.get(result.type)?.delimiter) ?? ",",
        };

        for (const finding of checkCell({ column, cell }))
          prepared.report.record({
            check: finding.check,
            column: finding.column,
            example: `${finding.column} ${finding.message} ${shownValues}`,
          });

        prepared.report.checkMutants(index, cell);
      }
    }
  }

  private decode(oid: number | undefined, text: string | null): unknown {
    if (text === null || oid === undefined || !(oid in this.parsers)) {
      return text;
    }

    const array = this.arrays.get(oid);

    return array === undefined
      ? this.parsers[oid](text)
      : decodeItems(parseTextArray(text, array.delimiter), this.parsers[array.element]);
  }
}

function isNullValue(column: InferredColumn, text: string | null): boolean {
  return text === null || (column.type.kind === "json" && text.trim() === "null");
}

function decodeItems(items: TextArray, parser: Parsers[number] | undefined): unknown[] {
  return items.map((item) => {
    if (Array.isArray(item)) {
      return decodeItems(item, parser);
    }

    return typeof item === "string" && parser !== undefined ? parser(item) : item;
  });
}

async function loadArrayTypes(session: ReservedSessionHandle): Promise<Map<number, ArrayType>> {
  const rows = await session.connection.unsafe<ArrayType[]>(`
  select t.oid::int as oid,
         coalesce(e.typdelim, de.typdelim, ',')::text as delimiter,
         coalesce(e.oid, de.oid)::int as element
    from pg_type t
    left join pg_type e on t.typcategory = 'A' and e.oid = t.typelem
    left join pg_type d on t.typtype = 'd' and d.oid = t.typbasetype
    left join pg_type de on d.typcategory = 'A' and de.oid = d.typelem
   where t.typcategory = 'A' or d.typcategory = 'A'`);

  return new Map(rows.map((row) => [row.oid, row]));
}

export async function toLiteralStatement(
  statement: string,
  literals: readonly string[],
): Promise<string> {
  const bytes = Buffer.from(statement);
  const { tokens } = await scan(statement);
  const parts: string[] = [];
  let at = 0;

  for (const token of tokens.filter((candidate) => candidate.tokenName === "PARAM")) {
    const literal = literals[Number(token.text.slice(1)) - 1] ?? "null";
    parts.push(bytes.subarray(at, token.start).toString(), literal);
    at = token.end;
  }

  return [...parts, bytes.subarray(at).toString()].join("");
}

async function isTransactionControl(statement: string): Promise<boolean> {
  const tree = await parse(statement).catch(() => undefined);

  return (tree?.stmts ?? []).some((entry) => {
    return entry.stmt !== undefined && "TransactionStmt" in entry.stmt;
  });
}

type RecordOptions = { check: CheckId; column: string; example: string };

interface MutantPlan {
  readonly mutation: Mutation;
  readonly columns: readonly InferredColumn[];
}

class StatementReportBuilder {
  ran = 0;
  private readonly findings = new Map<string, Finding>();
  private readonly nullColumns = new Set<number>();
  private readonly caughtMutations = new Set<Mutation>();
  private readonly plan: StatementPlan;
  private readonly mutants: readonly MutantPlan[];

  constructor(plan: StatementPlan) {
    this.plan = plan;

    this.mutants = MUTATIONS.flatMap((mutation) => {
      const columns = buildMutantColumns(mutation, plan);
      return columns === undefined ? [] : [{ mutation, columns }];
    });
  }

  checkMutants(index: number, cell: Cell): void {
    for (const { mutation, columns } of this.mutants) {
      const findings = checkCell({ column: columns[index], cell });

      if (findings.some((finding) => FAILING_CHECKS.includes(finding.check))) {
        this.caughtMutations.add(mutation);
      }
    }
  }

  recordNull(column: number): void {
    this.nullColumns.add(column);
  }

  record({ check, column, example }: RecordOptions): void {
    const key = `${check}\u0000${column}`;

    if (!this.findings.has(key)) {
      this.findings.set(key, { check, example });
    }
  }

  build(): StatementSoundness {
    return {
      id: this.plan.id,
      ran: this.ran,
      findings: [...this.findings.values()],
      neverNull: this.listNeverNull(),
      uncaughtMutations: this.listUncaughtMutations(),
    };
  }

  private listUncaughtMutations(): Mutation[] {
    if (this.ran === 0) {
      return [];
    }

    return this.mutants
      .map(({ mutation }) => mutation)
      .filter((mutation) => !this.caughtMutations.has(mutation));
  }

  private listNeverNull(): string[] {
    if (this.ran === 0) {
      return [];
    }

    return this.plan.columns
      .filter((column, index) => hasNullMember(column) && !this.nullColumns.has(index))
      .map((column) => column.name);
  }
}
