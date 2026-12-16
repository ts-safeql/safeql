import { type ReservedSessionHandle, isPostgresError } from "../db.ts";
import { quoteIdentifier } from "../sql-text.ts";
import { type SeedColumn, type SeedTable, loadCompositeFields, loadTables } from "./catalog.ts";
import {
  NULL_VALUE,
  type ValueSet,
  SHAPED_TEXT,
  buildArrayValues,
  buildCompositeValues,
  toCastLiterals,
  buildFreshLiteral,
  listScalarLiterals,
} from "./samples.ts";

type Row = readonly string[];

export type SeedState = "full" | "finite" | "sparse";
export const SEED_STATES: readonly SeedState[] = ["full", "finite", "sparse"];

type RowLayout = "varied" | "sparse";

interface StateRows {
  readonly valueSet: ValueSet;
  readonly layout: RowLayout;
}

const STATE_ROWS = {
  full: { valueSet: "full", layout: "varied" },
  finite: { valueSet: "finite", layout: "varied" },
  sparse: { valueSet: "finite", layout: "sparse" },
} satisfies Record<SeedState, StateRows>;

interface TablePlan {
  readonly table: SeedTable;
  readonly columns: readonly SeedColumn[];
  readonly pending: Row[];
}

interface OwnedSequence {
  readonly sequence: string;
  readonly table: string;
  readonly column: string;
  readonly start: string;
}

interface SelfReference {
  readonly table: string;
  readonly columns: readonly string[];
  readonly referenced: readonly string[];
}

export class SeedDataProvisioner {
  private readonly samples: ColumnSampleReader;
  private readonly fresh = new FreshKeyGenerator();
  private readonly session: ReservedSessionHandle;
  private readonly layout: RowLayout;

  constructor(session: ReservedSessionHandle, state: SeedState) {
    const { valueSet, layout }: StateRows = STATE_ROWS[state];
    this.session = session;
    this.layout = layout;
    this.samples = new ColumnSampleReader(session, valueSet);
  }

  async seed(): Promise<void> {
    for (const setting of SESSION_SETTINGS) await this.session.connection.unsafe(setting);
    await this.resetOwnedSequences();
    const plans: TablePlan[] = [];

    for (const table of await loadTables(this.session.connection))
      plans.push(await this.buildTable(table));

    let insertedInPass: number;

    do insertedInPass = await this.insertPass(plans);
    while (insertedInPass > 0);

    await this.clearSelfReferences();
  }

  private async buildTable(table: SeedTable): Promise<TablePlan> {
    const columns = table.columns.filter((column) => !column.skipped);
    const samples: string[][] = [];

    for (const column of columns) samples.push(await this.samples.buildColumnSamples(column));

    const pending = columns.length === 0 ? [[]] : BUILD_ROWS[this.layout]({ columns, samples });
    return { table, columns, pending };
  }

  private async insertPass(plans: readonly TablePlan[]): Promise<number> {
    let inserted = 0;

    for (const plan of plans) {
      const waiting = plan.pending.splice(0);

      for (const row of waiting) {
        const isInserted = await this.insertRow(plan, row);

        if (!isInserted) {
          plan.pending.push(row);
          continue;
        }

        inserted += 1;
      }
    }

    return inserted;
  }

  private async insertRow({ table, columns }: TablePlan, row: Row): Promise<boolean> {
    let attempt: Row | undefined = row;

    for (let retry = 0; retry < UNIQUE_RETRIES && attempt !== undefined; retry++) {
      const error = await this.session.runInSavepoint(
        buildInsertStatement({ table: table.name, columns, row: attempt }),
      );

      if (error === undefined) {
        return true;
      }

      const keyColumns = await this.findKeyColumns(error);

      attempt =
        keyColumns === undefined
          ? undefined
          : this.fresh.replace({ columns, row: attempt, keyColumns });
    }

    return false;
  }

  private async findKeyColumns(error: unknown): Promise<string[] | undefined> {
    if (!isPostgresError(error) || error.code !== UNIQUE_VIOLATION) {
      return undefined;
    }

    const index = [error.schema_name, error.constraint_name].map(String);
    const { connection } = this.session;
    const rows = await connection.unsafe<{ name: string }[]>(KEY_COLUMNS_QUERY, index);
    return rows.map((row) => row.name);
  }

  private async resetOwnedSequences(): Promise<void> {
    const { connection } = this.session;
    const owned = await connection.unsafe<OwnedSequence[]>(OWNED_SEQUENCES_QUERY);

    for (const { sequence, table, column, start } of owned) {
      const [row] = await connection.unsafe<{ next: string }[]>(
        `select greatest(max(${column})::numeric + 1, ${start})::text as next from ${table}`,
      );

      await connection.unsafe(`alter sequence ${sequence} restart with ${row.next}`);
    }
  }

  private async clearSelfReferences(): Promise<void> {
    const references = await this.session.connection.unsafe<SelfReference[]>(SELF_REFERENCES_QUERY);

    for (const reference of references) {
      const error = await this.session.runInSavepoint(buildNullLinkStatement(reference));

      if (error !== undefined) {
        await this.session.runInSavepoint(buildOtherLinkStatement(reference));
      }
    }
  }
}

function buildNullLinkStatement({ table, columns, referenced }: SelfReference): string {
  const link = columns.join(", ");
  const nulls = columns.map(() => "null").join(", ");
  return `update ${table} set (${link}) = row(${nulls}) where (${link}) = (${referenced.join(", ")})`;
}

function buildOtherLinkStatement({ table, columns, referenced }: SelfReference): string {
  const link = columns.join(", ");

  const [key, otherKey] = ["t", "o"].map((row) => {
    return referenced.map((name) => `${row}.${name}`).join(", ");
  });

  return `
    update ${table} t
       set (${link}) = (select ${otherKey} from ${table} o where (${otherKey}) <> (${key}) order by ${otherKey} limit 1)
     where (${link}) = (${key})`;
}

export class ColumnSampleReader {
  private readonly session: ReservedSessionHandle;
  private readonly valueSet: ValueSet;

  constructor(session: ReservedSessionHandle, valueSet: ValueSet) {
    this.session = session;
    this.valueSet = valueSet;
  }

  async buildColumnSamples(column: SeedColumn): Promise<string[]> {
    if (column.isArray) {
      const element = await this.findAcceptedElement(column);
      return [NULL_VALUE, ...(await this.filterAccepted(buildArrayValues(column, element)))];
    }

    const typed = await this.filterAccepted(await this.listCandidates(column, column.type));

    const shaped =
      typed.length === 0 ? await this.filterAccepted(toCastLiterals(column.type, SHAPED_TEXT)) : [];

    return [NULL_VALUE, ...typed, ...shaped];
  }

  private async listCandidates(column: SeedColumn, type: string): Promise<string[]> {
    if (column.kind === "c") {
      const fields = await loadCompositeFields(this.session.connection, column.type);
      const samples: string[][] = [];
      for (const field of fields) samples.push(await this.buildColumnSamples(field));
      return buildCompositeValues(type, buildVariedRows({ columns: fields, samples }));
    }

    const literals = [...column.constraintLiterals, ...listScalarLiterals(column, this.valueSet)];
    return toCastLiterals(type, [...new Set(literals)]);
  }

  private async findAcceptedElement(column: SeedColumn): Promise<string | undefined> {
    const shaped = toCastLiterals(column.element, SHAPED_TEXT);

    for (const value of [...(await this.listCandidates(column, column.element)), ...shaped]) {
      const isValueAccepted = await this.session.isAccepted(value);

      if (isValueAccepted) {
        return value;
      }
    }

    return undefined;
  }

  private async filterAccepted(candidates: readonly string[]): Promise<string[]> {
    const accepted: string[] = [];

    for (const value of candidates) {
      const isValueAccepted = await this.session.isAccepted(value);

      if (isValueAccepted) {
        accepted.push(value);
      }
    }

    return accepted;
  }
}

const SESSION_SETTINGS = [
  "set constraints all immediate",
  "set local timezone = 'UTC'",
  "set local datestyle = 'ISO, MDY'",
  "set local intervalstyle = 'postgres'",
];

const UNIQUE_RETRIES = 4;

interface BuildRowsOptions {
  readonly columns: readonly SeedColumn[];
  readonly samples: readonly (readonly string[])[];
}

const BUILD_ROWS = {
  varied: buildVariedRows,
  sparse: buildSparseRows,
} satisfies Record<RowLayout, (options: BuildRowsOptions) => Row[]>;

function buildVariedRows({ samples }: BuildRowsOptions): Row[] {
  const base = buildBaseRow(samples);

  const setValue = (index: number, value: string) => {
    return base.map((current, at) => (at === index ? value : current));
  };

  return [
    base,
    samples.map(() => NULL_VALUE),
    ...samples.flatMap((values, index) => values.map((value) => setValue(index, value))),
  ];
}

function buildSparseRows({ columns, samples }: BuildRowsOptions): Row[] {
  const base = buildBaseRow(samples);
  const blank = base.map((value, at) => (columns[at].notNull ? value : NULL_VALUE));

  return samples.flatMap((values, index) => {
    return values
      .filter((value) => value !== NULL_VALUE)
      .map((value) => blank.map((current, at) => (at === index ? value : current)));
  });
}

function buildBaseRow(samples: readonly (readonly string[])[]): Row {
  return samples.map((values) => values.find((value) => value !== NULL_VALUE) ?? NULL_VALUE);
}

type BuildInsertStatementOptions = { table: string; columns: readonly SeedColumn[]; row: Row };

function buildInsertStatement({ table, columns, row }: BuildInsertStatementOptions): string {
  if (columns.length === 0) {
    return `insert into ${table} default values`;
  }

  const names = columns.map((column) => quoteIdentifier(column.name)).join(", ");
  const values = row.join(", ");
  return `insert into ${table} (${names}) values (${values})`;
}

const UNIQUE_VIOLATION = "23505";

const KEY_COLUMNS_QUERY = `
  select att.attname::text as name
    from pg_class idx
    join pg_namespace ns on ns.oid = idx.relnamespace
    join pg_index key on key.indexrelid = idx.oid
   cross join unnest(key.indkey::int2[]) with ordinality part(attnum, position)
    left join pg_attribute att on att.attrelid = key.indrelid and att.attnum = part.attnum
   where ns.nspname = $1
     and idx.relname = $2
     and part.position <= key.indnkeyatts
   order by part.position`;

const OWNED_SEQUENCES_QUERY = `
  select s.oid::regclass::text as sequence,
         c.oid::regclass::text as table,
         quote_ident(a.attname) as column,
         ps.seqstart::text as start
    from pg_depend d
    join pg_class s on s.oid = d.objid and s.relkind = 'S'
    join pg_sequence ps on ps.seqrelid = s.oid
    join pg_class c on c.oid = d.refobjid
    join pg_attribute a on a.attrelid = c.oid and a.attnum = d.refobjsubid
   where d.classid = 'pg_class'::regclass
     and d.refclassid = 'pg_class'::regclass
     and d.deptype in ('a', 'i')
   order by s.oid`;

const SELF_REFERENCES_QUERY = `
  select c.conrelid::regclass::text as table,
         array(select quote_ident(a.attname)
                 from unnest(c.conkey) with ordinality k(attnum, position)
                 join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum
                order by k.position) as columns,
         array(select quote_ident(a.attname)
                 from unnest(c.confkey) with ordinality k(attnum, position)
                 join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.attnum
                order by k.position) as referenced
    from pg_constraint c
   where c.contype = 'f'
     and c.conrelid = c.confrelid
   order by c.oid`;

type ReplaceOptions = { columns: readonly SeedColumn[]; row: Row; keyColumns: readonly string[] };

class FreshKeyGenerator {
  private freshKeyCount = 0;

  replace({ columns, row, keyColumns }: ReplaceOptions): Row | undefined {
    const values = [...row];

    for (const name of keyColumns) {
      const index = columns.findIndex((column) => column.name === name);

      if (index < 0) {
        return undefined;
      }

      this.freshKeyCount += 1;
      const literal = buildFreshLiteral(columns[index], this.freshKeyCount);

      if (literal === undefined) {
        return undefined;
      }

      values[index] = literal;
    }

    return values;
  }
}
