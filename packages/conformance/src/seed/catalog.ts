import type { ReservedSql } from "../db.ts";

export interface SeedColumn {
  readonly name: string;
  readonly type: string;
  readonly category: string;
  readonly kind: string;
  readonly base: string;
  readonly isArray: boolean;
  readonly element: string;
  readonly labels: readonly string[];
  readonly skipped: boolean;
  readonly notNull: boolean;
  readonly constraintLiterals: readonly string[];
}

export interface SeedTable {
  readonly name: string;
  readonly columns: readonly SeedColumn[];
}

interface ColumnRow {
  readonly table_name: string;
  readonly column_name: string | null;
  readonly type: string | null;
  readonly category: string | null;
  readonly kind: string | null;
  readonly base: string | null;
  readonly is_array: boolean | null;
  readonly element: string | null;
  readonly labels: string[] | null;
  readonly skipped: boolean | null;
  readonly not_null: boolean | null;
  readonly constraint_literals: string[] | null;
}

export async function loadTables(connection: ReservedSql): Promise<SeedTable[]> {
  const rows = await connection.unsafe<ColumnRow[]>(TABLES_QUERY);
  const tables = Map.groupBy(rows, (row) => row.table_name);

  return [...tables].map(([name, tableRows]) => ({
    name,
    columns: tableRows.flatMap((row) => toColumn(row) ?? []),
  }));
}

export async function loadCompositeFields(
  connection: ReservedSql,
  type: string,
): Promise<SeedColumn[]> {
  const rows = await connection.unsafe<ColumnRow[]>(COMPOSITE_FIELDS_QUERY, [type]);
  return rows.flatMap((row) => toColumn(row) ?? []);
}

function toColumn(row: ColumnRow): SeedColumn | undefined {
  if (row.column_name === null || row.type === null) {
    return undefined;
  }

  return {
    name: row.column_name,
    type: row.type,
    category: row.category ?? "",
    kind: row.kind ?? "",
    base: row.base ?? "",
    isArray: row.is_array ?? false,
    element: row.element ?? "",
    labels: row.labels ?? [],
    skipped: row.skipped ?? false,
    notNull: row.not_null ?? false,
    constraintLiterals: row.constraint_literals ?? [],
  };
}

export const SEED_TYPES = `
  domain_chain(type_oid, step_oid) as (
      select oid, oid from pg_type
    union all
      select chain.type_oid, step.typbasetype
        from domain_chain chain
        join pg_type step on step.oid = chain.step_oid
       where step.typtype = 'd'
  ),
  undomained(type_oid, oid) as (
    select chain.type_oid, chain.step_oid
      from domain_chain chain
      join pg_type step on step.oid = chain.step_oid
     where step.typtype <> 'd'
  ),
  seed_type as (
    select declared.oid as type_oid,
           element.oid is not null as is_array,
           format_type(element.oid, null) as element,
           exists (select from domain_chain chain
                     join pg_type step on step.oid = chain.step_oid
                    where chain.type_oid = declared.oid and step.typnotnull) as not_null,
           base.typcategory::text as category,
           base.typtype::text as kind,
           base.typname::text as base,
           base.typrelid as relation,
           array(select label.enumlabel::text
                   from pg_enum label
                  where label.enumtypid = base.oid
                  order by label.enumsortorder) as labels
      from pg_type declared
      join undomained declared_plain on declared_plain.type_oid = declared.oid
      join pg_type plain on plain.oid = declared_plain.oid
      left join pg_type element
             on plain.typsubscript = 'array_subscript_handler'::regproc
            and element.oid = plain.typelem
      join undomained base_plain on base_plain.type_oid = coalesce(element.oid, plain.oid)
      join pg_type base on base.oid = base_plain.oid
  )`;

const ATTRIBUTE_FIELDS = `
         att.attname::text as column_name,
         format_type(att.atttypid, att.atttypmod) as type,
         seed_type.category,
         seed_type.kind,
         seed_type.base,
         seed_type.is_array,
         seed_type.element,
         seed_type.labels`;

const COMPOSITE_FIELDS_QUERY = `
  with recursive ${SEED_TYPES}
  select owner.type_oid::regtype::text as table_name,
         ${ATTRIBUTE_FIELDS},
         false as skipped,
         seed_type.not_null,
         '{}'::text[] as constraint_literals
    from seed_type owner
    join pg_attribute att
      on att.attrelid = owner.relation
     and att.attnum > 0
     and not att.attisdropped
    join seed_type on seed_type.type_oid = att.atttypid
   where owner.type_oid = $1::text::regtype
   order by att.attnum`;

const TABLES_QUERY = `
  with recursive ${SEED_TYPES}
  select rel.oid::regclass::text as table_name,
         ${ATTRIBUTE_FIELDS},
         att.attgenerated <> '' or att.attidentity <> '' as skipped,
         att.attnotnull or seed_type.not_null as not_null,
         array(
           select distinct '''' || literal.text[1] || ''''
             from (select pg_get_constraintdef(con.oid) as definition
                     from pg_constraint con
                    where con.contype = 'c'
                      and (   (con.conrelid = rel.oid and con.conkey = array[att.attnum])
                           or con.contypid in (select chain.step_oid
                                                 from domain_chain chain
                                                where chain.type_oid = att.atttypid))
                   union all
                   select pg_get_expr(part.relpartbound, part.oid)
                     from pg_inherits inh
                     join pg_class part on part.oid = inh.inhrelid
                     join pg_partitioned_table pt on pt.partrelid = inh.inhparent
                    where inh.inhparent = rel.oid
                      and att.attnum = any (pt.partattrs)) as source
            cross join regexp_matches(source.definition, '''((?:[^'']|'''')*)''', 'g') as literal(text)
            order by 1) as constraint_literals
    from pg_class rel
    join pg_namespace ns on ns.oid = rel.relnamespace
    left join pg_attribute att
           on att.attrelid = rel.oid
          and att.attnum > 0
          and not att.attisdropped
    left join seed_type on seed_type.type_oid = att.atttypid
   where rel.relkind = any ('{r,p}')
     and ns.nspname <> 'information_schema'
     and ns.nspname not like 'pg\\_%'
   order by rel.oid, att.attnum`;
