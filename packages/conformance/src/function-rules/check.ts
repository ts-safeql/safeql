import type { Sql } from "postgres";
import type { FunctionRule, NullClass, OperatorRule } from "@ts-safeql/engine";
import { SAMPLE_ENUM, SAMPLE_SEQUENCE, toNullLiteral, resolveArgumentSamples } from "./samples.ts";

interface CheckFunctionRulesOptions {
  readonly sql: Sql;
  readonly functionRules: readonly FunctionRule[];
  readonly operatorRules: readonly OperatorRule[];
}

interface Overload {
  readonly name: string;
  readonly args: readonly string[];
  readonly strict: boolean;
  readonly returnsSet: boolean;
  readonly variadic: string | null;
}

interface Operator extends Overload {
  readonly operator: string;
}

interface Violation {
  readonly rule: string;
  readonly target: string;
  readonly problem: string;
}

interface FunctionRulesReport {
  readonly overloads: number;
  readonly samples: number;
  readonly violations: readonly Violation[];
}

export async function checkFunctionRules({
  sql,
  functionRules,
  operatorRules,
}: CheckFunctionRulesOptions): Promise<FunctionRulesReport> {
  await sql.unsafe("set statement_timeout = '2s'");
  await sql.unsafe(`create temporary sequence if not exists ${SAMPLE_SEQUENCE}`);
  await sql.unsafe(`drop type if exists pg_temp.${SAMPLE_ENUM}`);
  await sql.unsafe(`create type pg_temp.${SAMPLE_ENUM} as enum ('sad', 'calm')`);
  const [server] = await sql.unsafe<{ major: number }[]>(MAJOR_VERSION_STATEMENT);
  const present = functionRules.filter(({ since = 0 }) => since <= server.major);
  const names = [...new Set(present.map((rule) => rule.name))];
  const overloads = await sql.unsafe<Overload[]>(OVERLOADS_STATEMENT, [names]);
  const violations: Violation[] = [];
  let checked = 0;
  let sampled = 0;

  for (const rule of present) {
    const covered = listCoveredOverloads(rule, overloads);

    violations.push(
      ...listMissingOverloads(rule, covered).map((target) => ({
        rule: rule.id,
        target,
        problem: "listed, but no such pg_catalog function",
      })),
    );

    for (const overload of covered) {
      const run = await runOverload({ sql, rule, overload });
      checked++;
      sampled += run.ran;
      const target = formatSignature(overload);
      violations.push(...listOverloadViolations({ rule, overload, target, run }));
    }
  }

  const operatorNames = operatorRules.flatMap((rule) => rule.names);
  const operators = await sql.unsafe<Operator[]>(OPERATORS_STATEMENT, [
    operatorNames,
    UNSUPPORTED_OPERATOR_FUNCTIONS,
  ]);

  for (const operator of operators) {
    const rule = findOperatorRule(operatorRules, operator);

    if (rule === undefined) {
      continue;
    }

    const run = await runOverload({ sql, rule, overload: operator });
    checked++;
    sampled += run.ran;
    const target = formatOperator(operator);
    violations.push(...listOverloadViolations({ rule, overload: operator, target, run }));
  }

  return { overloads: checked, samples: sampled, violations };
}

function listCoveredOverloads(rule: FunctionRule, overloads: readonly Overload[]): Overload[] {
  const named = overloads.filter((overload) => overload.name === rule.name);

  if (rule.argTypes === "every-overload") {
    return named;
  }

  const listed = rule.argTypes.map((signature) => signature.join(","));
  return named.filter((overload) => listed.includes(overload.args.join(",")));
}

function listMissingOverloads(rule: FunctionRule, covered: readonly Overload[]): string[] {
  if (rule.argTypes === "every-overload") {
    return covered.length === 0 ? [`${rule.name}(...)`] : [];
  }

  const present = covered.map((overload) => overload.args.join(","));

  return rule.argTypes
    .filter((signature) => !present.includes(signature.join(",")))
    .map((args) => formatSignature({ name: rule.name, args }));
}

function findOperatorRule(
  rules: readonly OperatorRule[],
  { operator, args }: Operator,
): OperatorRule | undefined {
  return rules.find(({ names, operandTypes }) => {
    return names.includes(operator) && args.every((arg) => operandTypes?.includes(arg) ?? true);
  });
}

type Signature = { readonly name: string; readonly args: readonly string[] };

function formatSignature(overload: Signature): string {
  return `${overload.name}(${overload.args.join(", ")})`;
}

function formatOperator({ operator, args }: Operator): string {
  return [...args.slice(0, -1), operator, ...args.slice(-1)].join(" ");
}

function listCallShapes(overload: Overload): readonly (readonly string[])[] {
  if (overload.variadic === null) {
    return [overload.args];
  }

  const fixed = overload.args.slice(0, -1);
  const element = overload.variadic;

  return [
    [...fixed, element],
    [...fixed, element, element],
  ];
}

const POLYMORPHIC = new Set([
  "any",
  "anyelement",
  "anyarray",
  "anynonarray",
  "anyenum",
  "anycompatible",
  "anycompatiblearray",
  "anyrange",
  "anymultirange",
  "record",
]);

function formatTypedValue(value: string, type: string): string {
  if (POLYMORPHIC.has(type) || /::[\w ]+(\(\d+\))?(\[\])?$/.test(value)) {
    return value;
  }

  return `(${value})::pg_catalog.${type}`;
}

const MAX_SAMPLES = 160;
const SAMPLE_STRIDE = 7919;

function pickSamples(lists: readonly (readonly string[])[], limit: number): string[][] {
  if (lists.some((list) => list.length === 0)) {
    return [];
  }

  const size = lists.reduce((product, list) => product * list.length, 1);
  const stride = size > limit && size % SAMPLE_STRIDE !== 0 ? SAMPLE_STRIDE : 1;

  return Array.from({ length: Math.min(size, limit) }, (_, sample) => {
    let index = (sample * stride) % size;
    const picked: string[] = [];

    for (const list of [...lists].reverse()) {
      picked.unshift(list[index % list.length]);
      index = Math.floor(index / list.length);
    }

    return picked;
  });
}

type BuildArgumentListsOptions = {
  nullClass: NullClass;
  samples: readonly (readonly string[])[];
  nulls: readonly (string | null)[];
};

function buildArgumentLists({ nullClass, samples, nulls }: BuildArgumentListsOptions): string[][] {
  const withNull = samples.map((values, index) => {
    const value = nulls[index];
    return value === null ? values : [...values, value];
  });

  switch (nullClass) {
    case "never-null":
      return pickSamples(withNull, MAX_SAMPLES);
    case "first-arg": {
      const [firstSamples = []] = samples;
      const [, ...restWithNull] = withNull;
      return pickSamples([firstSamples, ...restWithNull], MAX_SAMPLES);
    }
    case "any-arg":
      return pickSamples(withNull, MAX_SAMPLES).filter((args) => {
        return args.some((arg, index) => arg !== nulls[index]);
      });
    default:
      return pickSamples(samples, MAX_SAMPLES);
  }
}

function buildCallSql(overload: Overload, args: readonly string[]): string {
  const call = `pg_catalog.${overload.name}(${args.join(", ")})`;

  return overload.returnsSet
    ? `select count(*) filter (where r.v is null) > 0 as n from ${call} as r(v)`
    : `select (${call}) is null as n`;
}

const CHECKED_CLASSES = new Set<NullClass>(["never-null", "all-args", "first-arg", "any-arg"]);

interface OverloadRun {
  readonly ran: number;
  readonly nulls: readonly string[];
  readonly untyped: readonly string[];
}

type CheckedRule = Pick<FunctionRule, "id" | "result" | "strict" | "fields">;
type RunOverloadOptions = { sql: Sql; rule: CheckedRule; overload: Overload };

async function runOverload({ sql, rule, overload }: RunOverloadOptions): Promise<OverloadRun> {
  let ran = 0;
  const nulls: string[] = [];
  const untyped: string[] = [];

  for (const shape of listCallShapes(overload)) {
    const samples = shape.map((type, position) => {
      const fields = position === 0 ? rule.fields?.map((field) => `'${field}'`) : undefined;
      const values = fields ?? resolveArgumentSamples({ fn: overload.name, position, type });
      return values.map((value) => formatTypedValue(value, type));
    });

    untyped.push(...shape.filter((_, position) => samples[position].length === 0));
    const nullValues = shape.map(toNullLiteral);

    for (const args of buildArgumentLists({ nullClass: rule.result, samples, nulls: nullValues })) {
      try {
        const [row] = await sql.unsafe<{ n: boolean }[]>(buildCallSql(overload, args));
        ran++;

        if (row?.n === true) {
          nulls.push(args.join(", "));
        }
      } catch {
        continue;
      }
    }
  }

  return { ran, nulls, untyped: [...new Set(untyped)] };
}

type ListOverloadViolationsOptions = {
  rule: CheckedRule;
  overload: Overload;
  target: string;
  run: OverloadRun;
};

function listOverloadViolations({
  rule,
  overload,
  target,
  run,
}: ListOverloadViolationsOptions): Violation[] {
  const buildViolation = (problem: string): Violation => ({ rule: rule.id, target, problem });
  const found: Violation[] = [];

  if (rule.strict && !overload.strict) {
    found.push(buildViolation("marked strict, but not proisstrict"));
  }

  if (run.untyped.length > 0) {
    found.push(buildViolation(`no argument samples for ${run.untyped.join(", ")}`));
  }

  if (run.untyped.length === 0 && run.ran === 0) {
    found.push(buildViolation("never ran: every sample raised an error"));
  }

  const [firstNull] = run.nulls;

  if (CHECKED_CLASSES.has(rule.result) && firstNull !== undefined) {
    found.push(buildViolation(`${rule.result}, but returned NULL for (${firstNull})`));
  }

  return found;
}

const MAJOR_VERSION_STATEMENT =
  "select current_setting('server_version_num')::int / 10000 as major";

const OVERLOAD_COLUMNS = `
  p.proname::text as name,
  coalesce(array(
    select t.typname::text
    from unnest(p.proargtypes::oid[]) with ordinality as a(type, position)
    join pg_type t on t.oid = a.type
    order by a.position
  ), '{}') as args,
  p.proisstrict as strict,
  p.proretset as "returnsSet",
  case when p.provariadic = 0 then null
       when p.provariadic = '"any"'::regtype then 'any'
       else (select t.typname::text from pg_type t where t.oid = p.provariadic) end as variadic`;

const OVERLOADS_STATEMENT = `
select ${OVERLOAD_COLUMNS}
from pg_proc p
where p.pronamespace = 'pg_catalog'::regnamespace and p.prokind = 'f' and p.proname = any($1)
order by p.proname, p.oid`;

const UNSUPPORTED_OPERATOR_FUNCTIONS = ["aclinsert", "aclremove"];

const OPERATORS_STATEMENT = `
select o.oprname::text as operator, ${OVERLOAD_COLUMNS}
from pg_operator o
join pg_proc p on p.oid = o.oprcode
where o.oprnamespace = 'pg_catalog'::regnamespace and o.oprname = any($1) and p.proname <> all($2)
order by o.oprname, o.oid`;
