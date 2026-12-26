import type { ArrayElementPolicy, Oid } from "./types";

export type BuiltinCall = Readonly<{ location: number; id: Oid | null }>;

export type Proof = Readonly<
  | { kind: "literal" }
  | { kind: "catalog-not-null"; table: Oid; column: number }
  | { kind: "rule"; rule: string; builtins: readonly BuiltinCall[] }
  | {
      kind: "narrowed";
      rule: string;
      by:
        | "where"
        | "join-on"
        | "having"
        | "case-when"
        | "filter"
        | "and-guard"
        | "or-guard"
        | "outer-join"
        | "strict-call"
        | "write";
      builtins: readonly BuiltinCall[];
    }
>;

type NullReason = Readonly<
  | { kind: "catalog-nullable" | "no-rule" }
  | { kind: "outer-join"; rangeEntry: string }
  | { kind: "rule"; rule: string }
  | { kind: "not-builtin"; name: string }
>;

export type Nullability = Readonly<
  | { kind: "nonnull"; proof: Proof }
  | { kind: "assumed"; policy: "array-elements" }
  | { kind: "nullable"; reason: NullReason }
>;

export type NullClass =
  | "never-null"
  | "all-args"
  | "first-arg"
  | "any-arg"
  | "maybe-null"
  | "empty-input-null"
  | "empty-or-all-null-input-null";

export interface FunctionRule {
  readonly id: string;
  readonly name: string;
  readonly argTypes: readonly (readonly string[])[] | "every-overload";
  readonly result: NullClass;
  readonly strict: boolean;
  /** The constants its first argument must be one of. */
  readonly fields?: readonly string[];
  /** The first PostgreSQL major version that has the function. */
  readonly since?: number;
}

export interface OperatorRule {
  readonly id: string;
  readonly names: readonly string[];
  readonly result: NullClass;
  readonly strict: boolean;
  readonly operandTypes?: readonly string[];
}

export const UNPROVEN: Nullability = { kind: "nullable", reason: { kind: "no-rule" } };
export const LITERAL: Nullability = { kind: "nonnull", proof: { kind: "literal" } };

export function buildNonnull(rule: string): Nullability {
  return buildCitedNonnull(rule, []);
}

export function buildCitedNonnull(rule: string, builtins: readonly BuiltinCall[]): Nullability {
  return { kind: "nonnull", proof: { kind: "rule", rule, builtins } };
}

export function buildNullable(rule: string): Nullability {
  return { kind: "nullable", reason: { kind: "rule", rule } };
}

export type RejectedKey = Readonly<{ key: string; builtins: readonly BuiltinCall[] }>;
export type NarrowedBy = Extract<Proof, { kind: "narrowed" }>["by"];

const NARROWING_RULES = {
  where: "null-rejecting-condition-narrows",
  "join-on": "null-rejecting-condition-narrows",
  having: "null-rejecting-condition-narrows",
  "case-when": "case-when-narrows",
  filter: "aggregate-filter-narrows",
  "and-guard": "is-not-null-guard-narrows-and",
  "or-guard": "is-null-guard-narrows-or",
  "outer-join": "outer-join-keeps-every-row",
  "strict-call": "strict-function-skips-null-arguments",
  write: "non-null-write-narrows",
};

export function buildNarrowed(by: NarrowedBy, builtins: readonly BuiltinCall[]): Nullability {
  return { kind: "nonnull", proof: { kind: "narrowed", rule: NARROWING_RULES[by], by, builtins } };
}

export function removeBuiltins(nullability: Nullability): Nullability {
  const { proof } = nullability.kind === "nonnull" ? nullability : { proof: null };

  if (proof === null || !("builtins" in proof)) {
    return nullability;
  }

  return { kind: "nonnull", proof: { ...proof, builtins: [] } };
}

export function buildNotBuiltin(name: string): Nullability {
  return { kind: "nullable", reason: { kind: "not-builtin", name } };
}

export function toElementNullability(policy: ArrayElementPolicy): Nullability {
  return policy === "assume-non-null" ? ASSUMED_ELEMENTS : UNPROVEN_ELEMENTS;
}

export const USER_CAST = buildNotBuiltin("cast");

const ASSUMED_ELEMENTS: Nullability = { kind: "assumed", policy: "array-elements" };
const UNPROVEN_ELEMENTS = buildNullable("array-elements-can-be-null");

export const CASTS_OF_INFINITY_TO_NULL: ReadonlySet<string> = new Set([
  "timestamp time",
  "timestamptz time",
  "timestamptz timetz",
]);

export const FINITE_TIMESTAMP_FUNCTIONS: ReadonlySet<string> = new Set([
  "now",
  "clock_timestamp",
  "statement_timestamp",
  "transaction_timestamp",
]);

export const INFINITY_KEEPING_FUNCTIONS: ReadonlySet<string> = new Set(["date_trunc", "timezone"]);

const STRICT_SET_RETURNING = [
  "generate_series",
  "generate_subscripts",
  "json_array_elements",
  "jsonb_array_elements",
  "json_object_keys",
  "jsonb_object_keys",
  "jsonb_path_query",
  "jsonb_path_query_tz",
  "regexp_matches",
  "regexp_split_to_table",
];

export const SET_RETURNING: ReadonlySet<string> = new Set([
  ...STRICT_SET_RETURNING,
  "string_to_table",
]);

interface BuildOperatorRuleOptions {
  readonly id: string;
  readonly names: string;
  readonly result: NullClass;
  readonly strict?: boolean;
  readonly types?: string;
}

function buildOperatorRule({
  id,
  names,
  result,
  strict = true,
  types = "",
}: BuildOperatorRuleOptions) {
  const rule: OperatorRule = { id, names: names.split(" "), result, strict };
  return types === "" ? rule : { ...rule, operandTypes: types.split(" ") };
}

interface BuildFunctionRuleOptions {
  readonly name: string;
  readonly result: NullClass;
  readonly strict: boolean;
  readonly signatures?: string;
  readonly fields?: string;
  readonly since?: number;
}

function buildFunctionRule(options: BuildFunctionRuleOptions): FunctionRule {
  const { name, result, strict, signatures, fields, since } = options;
  const argTypes = signatures?.split(" ").map((signature) => signature.split(",").filter(Boolean));

  return {
    id: `${name}${fields === undefined ? "" : "-of-listed-field"}-${CONCLUSIONS[result]}`,
    name,
    argTypes: argTypes ?? "every-overload",
    result,
    strict,
    fields: fields?.split(" "),
    since,
  };
}

interface BuildRuleSeriesOptions {
  readonly names: string;
  readonly result: NullClass;
  readonly strict: boolean;
  readonly signatures?: string;
  readonly fields?: string;
  readonly since?: number;
}

function buildRuleSeries({ names, ...shared }: BuildRuleSeriesOptions): FunctionRule[] {
  return names.split(" ").map((name) => buildFunctionRule({ ...shared, name }));
}

function toWindowRule(rule: FunctionRule): FunctionRule {
  return { ...rule, id: `window-${rule.id}` };
}

function buildClassEntries(result: NullClass, ids: readonly string[]) {
  return ids.map((id) => [id, result] as const);
}

const CONCLUSIONS = {
  "never-null": "never-null",
  "all-args": "nonnull-with-nonnull-args",
  "first-arg": "nonnull-with-nonnull-first-arg",
  "any-arg": "nonnull-with-any-nonnull-arg",
  "maybe-null": "can-be-null",
  "empty-input-null": "null-on-empty-input",
  "empty-or-all-null-input-null": "null-on-empty-or-all-null-input",
} as const satisfies Record<NullClass, string>;

export const expressionClasses: ReadonlyMap<string, NullClass> = new Map([
  ...buildClassEntries("never-null", [
    "constant-never-null",
    "nonnull-parameter-never-null",
    "null-test-never-null",
    "boolean-test-never-null",
    "distinct-test-never-null",
    "exists-never-null",
    "array-subquery-never-null",
    "array-constructor-never-null",
    "row-constructor-never-null",
    "sql-value-function-never-null",
    "grouping-never-null",
    "json-constructor-never-null",
  ]),
  ...buildClassEntries("all-args", [
    "cast-nonnull-with-nonnull-input",
    "boolean-operator-nonnull-with-nonnull-args",
    "in-list-nonnull-with-nonnull-args",
    "pattern-match-nonnull-with-nonnull-args",
    "between-nonnull-with-nonnull-args",
    "any-all-array-nonnull-with-nonnull-args",
    "any-all-subquery-nonnull-with-nonnull-args",
    "case-nonnull-with-nonnull-results",
    "collate-nonnull-with-nonnull-input",
    "json-serialize-nonnull-with-nonnull-input",
  ]),
  ...buildClassEntries("any-arg", [
    "coalesce-nonnull-with-any-nonnull-arg",
    "greatest-least-nonnull-with-any-nonnull-arg",
    "xmlconcat-nonnull-with-any-nonnull-arg",
  ]),
]);

export const operatorRules: readonly OperatorRule[] = [
  buildOperatorRule({
    id: "comparison-nonnull-with-nonnull-args",
    names: "= <> < > <= >= ~=",
    result: "all-args",
  }),
  buildOperatorRule({
    id: "path-concat-can-be-null",
    names: "+",
    result: "maybe-null",
    types: "path",
  }),
  buildOperatorRule({
    id: "arithmetic-nonnull-with-nonnull-args",
    names: "+ - * / % ^ |/ ||/ @",
    result: "all-args",
  }),
  buildOperatorRule({
    id: "pattern-operator-nonnull-with-nonnull-args",
    names: "~~ !~~ ~~* !~~* ~ !~ ~* !~* ^@",
    result: "all-args",
  }),
  buildOperatorRule({
    id: "bitwise-nonnull-with-nonnull-args",
    names: "& | << >>",
    result: "all-args",
  }),
  buildOperatorRule({
    id: "overlap-containment-nonnull-with-nonnull-args",
    names: "&& @> <@ <<= >>= &< &> -|-",
    result: "all-args",
  }),
  buildOperatorRule({
    id: "jsonb-key-path-nonnull-with-nonnull-args",
    names: "? ?| ?& #-",
    result: "all-args",
  }),
  buildOperatorRule({
    id: "concat-nonnull-with-nonnull-args",
    names: "||",
    result: "all-args",
    strict: false,
  }),
  buildOperatorRule({
    id: "json-access-can-be-null",
    names: "-> ->> #> #>>",
    result: "maybe-null",
  }),
  buildOperatorRule({
    id: "bitwise-xor-nonnull-with-nonnull-args",
    names: "#",
    result: "all-args",
    types: "int2 int4 int8 bit",
  }),
  buildOperatorRule({ id: "hash-operator-can-be-null", names: "#", result: "maybe-null" }),
  buildOperatorRule({
    id: "text-search-nonnull-with-nonnull-args",
    names: "@@ !!",
    result: "all-args",
    types: "tsvector tsquery text",
  }),
  buildOperatorRule({ id: "jsonpath-match-can-be-null", names: "@@ @?", result: "maybe-null" }),
  buildOperatorRule({
    id: "path-distance-can-be-null",
    names: "<->",
    result: "maybe-null",
    types: "path",
  }),
  buildOperatorRule({
    id: "distance-nonnull-with-nonnull-args",
    names: "<->",
    result: "all-args",
  }),
];

export const functionRules: readonly FunctionRule[] = [
  ...buildRuleSeries({
    result: "never-null",
    strict: false,
    names: "now clock_timestamp statement_timestamp transaction_timestamp",
  }),
  ...buildRuleSeries({
    result: "never-null",
    strict: false,
    signatures: "",
    names: `random gen_random_uuid pi timeofday version current_database pg_client_encoding pg_backend_pid pg_is_in_recovery pg_postmaster_start_time pg_conf_load_time pg_trigger_depth pg_current_xact_id pg_current_snapshot txid_current txid_current_snapshot`,
  }),
  ...buildRuleSeries({
    result: "never-null",
    strict: false,
    signatures: "",
    names: "uuidv4 uuidv7",
    since: 18,
  }),
  ...buildRuleSeries({
    result: "never-null",
    strict: false,
    names: `concat num_nulls num_nonnulls quote_nullable json_build_object jsonb_build_object json_build_array jsonb_build_array`,
  }),
  buildFunctionRule({ name: "concat_ws", result: "first-arg", strict: false }),
  buildFunctionRule({ name: "nextval", result: "all-args", strict: true }),
  buildFunctionRule({
    name: "lower",
    result: "all-args",
    strict: true,
    signatures: "text",
  }),
  buildFunctionRule({
    name: "upper",
    result: "all-args",
    strict: true,
    signatures: "text",
  }),
  buildFunctionRule({
    name: "lower",
    result: "maybe-null",
    strict: true,
    signatures: "anyrange anymultirange",
  }),
  buildFunctionRule({
    name: "upper",
    result: "maybe-null",
    strict: true,
    signatures: "anyrange anymultirange",
  }),
  ...buildRuleSeries({
    result: "all-args",
    strict: true,
    names: `length char_length octet_length btrim ltrim rtrim left right lpad rpad md5 initcap ascii chr strpos translate replace repeat reverse split_part regexp_replace substr`,
  }),
  buildFunctionRule({
    name: "substring",
    result: "all-args",
    strict: true,
    signatures: "text,int4 text,int4,int4 bytea,int4 bytea,int4,int4 bit,int4 bit,int4,int4",
  }),
  buildFunctionRule({
    name: "substring",
    result: "maybe-null",
    strict: true,
    signatures: "text,text text,text,text",
  }),
  buildFunctionRule({ name: "regexp_match", result: "maybe-null", strict: true }),
  ...buildRuleSeries({ result: "all-args", strict: true, names: "abs round" }),
  buildFunctionRule({
    name: "trunc",
    result: "all-args",
    strict: true,
    signatures: "numeric numeric,int4 float8 macaddr macaddr8",
  }),
  ...buildRuleSeries({
    result: "all-args",
    strict: true,
    names: `floor ceil ceiling sign sqrt cbrt exp ln log log10 power mod sin cos tan asin acos atan degrees radians isfinite current_schemas`,
  }),
  buildFunctionRule({
    name: "to_char",
    result: "all-args",
    strict: true,
    signatures: "int4,text int8,text numeric,text float4,text float8,text",
  }),
  buildFunctionRule({
    name: "to_char",
    result: "maybe-null",
    strict: true,
    signatures: "timestamp,text timestamptz,text interval,text",
  }),
  ...buildRuleSeries({
    result: "maybe-null",
    strict: true,
    names: "date_part extract",
  }),
  buildFunctionRule({
    name: "date_part",
    result: "all-args",
    strict: true,
    signatures: "text,time text,timetz",
  }),
  buildFunctionRule({
    name: "extract",
    result: "all-args",
    strict: true,
    signatures: "text,time text,timetz",
  }),
  ...buildRuleSeries({
    result: "all-args",
    strict: true,
    names: "date_part extract",
    signatures: "text,date text,timestamp text,timestamptz text,interval",
    fields: "epoch year decade century millennium",
  }),
  buildFunctionRule({ name: "date_trunc", result: "all-args", strict: true }),
  buildFunctionRule({ name: "age", result: "all-args", strict: true }),
  buildFunctionRule({ name: "array_length", result: "maybe-null", strict: true }),
  buildFunctionRule({ name: "array_position", result: "maybe-null", strict: false }),
  buildFunctionRule({ name: "cardinality", result: "all-args", strict: true }),
  buildFunctionRule({
    name: "array_to_string",
    result: "all-args",
    strict: true,
    signatures: "anyarray,text",
  }),
  buildFunctionRule({ name: "array_append", result: "never-null", strict: false }),
  buildFunctionRule({ name: "array_cat", result: "any-arg", strict: false }),
  ...buildRuleSeries({
    result: "first-arg",
    strict: false,
    names: "array_remove array_replace array_positions string_to_array",
  }),
  ...buildRuleSeries({
    result: "all-args",
    strict: true,
    names: `to_json to_jsonb row_to_json jsonb_typeof json_typeof jsonb_strip_nulls quote_literal quote_ident to_hex encode decode to_timestamp to_date isempty lower_inf upper_inf lower_inc upper_inc range_merge`,
  }),
  ...buildRuleSeries({
    result: "never-null",
    strict: true,
    names: STRICT_SET_RETURNING.join(" "),
  }),
  buildFunctionRule({
    name: "string_to_table",
    result: "never-null",
    strict: false,
    signatures: "text,text",
  }),
  ...buildRuleSeries({
    result: "maybe-null",
    strict: true,
    names: "json_extract_path jsonb_extract_path json_extract_path_text jsonb_extract_path_text",
  }),
  buildFunctionRule({
    name: "current_setting",
    result: "all-args",
    strict: true,
    signatures: "text",
  }),
  buildFunctionRule({
    name: "current_setting",
    result: "maybe-null",
    strict: true,
    signatures: "text,bool",
  }),
  buildFunctionRule({
    name: "current_schema",
    result: "maybe-null",
    strict: false,
    signatures: "",
  }),
  buildFunctionRule({
    name: "inet_server_addr",
    result: "maybe-null",
    strict: false,
    signatures: "",
  }),
  ...buildRuleSeries({
    result: "all-args",
    strict: true,
    names: "host masklen network",
  }),
  ...buildRuleSeries({
    result: "all-args",
    strict: true,
    names: "int4multirange int8multirange nummultirange datemultirange tsmultirange tstzmultirange",
  }),
  ...buildRuleSeries({
    result: "never-null",
    strict: false,
    names: "int4range int8range numrange daterange tsrange tstzrange",
  }),
  ...buildRuleSeries({
    result: "all-args",
    strict: true,
    names: `regexp_split_to_array trim_array array_shuffle array_sample array_larger array_smaller jsonb_pretty convert_to sha224 sha256 sha384 sha512 to_tsvector broadcast get_bit bit_count point`,
  }),
  ...buildRuleSeries({
    result: "never-null",
    strict: false,
    names: "array_prepend array_fill enum_first enum_last enum_range",
  }),
  ...buildRuleSeries({
    result: "all-args",
    strict: true,
    names: `hashtext hashtextextended pg_try_advisory_lock pg_try_advisory_lock_shared pg_try_advisory_xact_lock pg_try_advisory_xact_lock_shared pg_advisory_unlock pg_advisory_unlock_shared pg_advisory_lock pg_advisory_lock_shared pg_advisory_xact_lock pg_advisory_xact_lock_shared`,
  }),
  ...buildRuleSeries({
    result: "all-args",
    strict: true,
    names: `character_length bit_length position overlay starts_with normalize is_normalized unistr regexp_count regexp_instr regexp_like parse_ident convert convert_from get_byte set_byte set_bit`,
  }),
  buildFunctionRule({ name: "format", result: "first-arg", strict: false }),
  ...buildRuleSeries({
    result: "all-args",
    strict: true,
    names: "to_bin to_oct unicode_assigned",
    since: 17,
  }),
  ...buildRuleSeries({
    result: "all-args",
    strict: true,
    names: "casefold crc32 crc32c",
    since: 18,
  }),
  ...buildRuleSeries({
    result: "all-args",
    strict: true,
    names: `make_date make_time make_timestamp make_timestamptz make_interval justify_days justify_hours justify_interval date_bin date_add date_subtract timezone`,
  }),
  buildFunctionRule({ name: "overlaps", result: "all-args", strict: false }),
  ...buildRuleSeries({
    result: "all-args",
    strict: true,
    names: `div pow gcd lcm factorial width_bucket trim_scale atan2 cot sinh cosh tanh asinh acosh atanh sind cosd tand cotd asind acosd atand atan2d erf erfc random_normal`,
  }),
  buildFunctionRule({ name: "random", result: "all-args", strict: true, since: 17 }),
  ...buildRuleSeries({ result: "all-args", strict: true, names: "gamma lgamma", since: 18 }),
  buildFunctionRule({
    name: "uuidv7",
    result: "all-args",
    strict: true,
    signatures: "interval",
    since: 18,
  }),
  ...buildRuleSeries({
    result: "all-args",
    strict: true,
    names: `json_array_length jsonb_array_length json_object jsonb_object json_strip_nulls array_to_json jsonb_set jsonb_insert jsonb_path_query_array jsonb_path_query_array_tz`,
  }),
  buildFunctionRule({ name: "jsonb_set_lax", result: "all-args", strict: false }),
  ...buildRuleSeries({
    result: "all-args",
    strict: true,
    names: "array_reverse array_sort",
    since: 18,
  }),
  buildFunctionRule({ name: "multirange", result: "all-args", strict: true }),
  ...buildRuleSeries({
    result: "all-args",
    strict: true,
    names: `to_tsquery plainto_tsquery phraseto_tsquery websearch_to_tsquery tsquery_phrase numnode querytree ts_rewrite ts_rank ts_rank_cd ts_headline ts_delete ts_filter setweight strip tsvector_to_array array_to_tsvector json_to_tsvector jsonb_to_tsvector`,
  }),
  ...buildRuleSeries({
    result: "all-args",
    strict: true,
    names: "abbrev family hostmask netmask set_masklen inet_merge inet_same_family",
  }),
  ...buildRuleSeries({
    result: "all-args",
    strict: true,
    names: "xpath xpath_exists xmlexists xmlcomment xml_is_well_formed",
  }),
  ...buildRuleSeries({
    result: "all-args",
    strict: true,
    names: `currval setval setseed pg_sleep pg_sleep_for pg_sleep_until pg_column_size pg_size_pretty pg_size_bytes pg_input_is_valid pg_snapshot_xmin pg_snapshot_xmax pg_visible_in_snapshot`,
  }),
  ...buildRuleSeries({
    result: "never-null",
    strict: false,
    names: `set_config pg_notify pg_typeof lastval get_current_ts_config pg_advisory_unlock_all`,
  }),
  buildFunctionRule({ name: "error_on_null", result: "never-null", strict: false, since: 19 }),
];

export const NONNULL_EXTENSION_FUNCTIONS: ReadonlyMap<string, string> = new Map([
  ["uuid_generate_v1", "uuid-ossp"],
  ["uuid_generate_v1mc", "uuid-ossp"],
  ["uuid_generate_v4", "uuid-ossp"],
]);

export const STRICT_OPERATOR_EXTENSIONS: ReadonlySet<string> = new Set(["citext"]);

export const aggregateRules: readonly FunctionRule[] = [
  buildFunctionRule({ name: "count", result: "never-null", strict: false }),
  ...buildRuleSeries({
    result: "empty-input-null",
    strict: false,
    names: `array_agg json_agg jsonb_agg json_agg_strict jsonb_agg_strict json_object_agg jsonb_object_agg json_object_agg_strict jsonb_object_agg_strict json_object_agg_unique jsonb_object_agg_unique json_object_agg_unique_strict jsonb_object_agg_unique_strict`,
  }),
  ...buildRuleSeries({
    result: "empty-or-all-null-input-null",
    strict: true,
    names: `sum avg min max bool_and bool_or every bit_and bit_or string_agg percentile_cont percentile_disc mode bit_xor any_value stddev_pop var_pop covar_pop regr_sxx regr_syy regr_sxy regr_avgx regr_avgy`,
  }),
  ...buildRuleSeries({
    result: "never-null",
    strict: false,
    names: "regr_count rank dense_rank percent_rank cume_dist",
  }),
];

export const windowRules: readonly FunctionRule[] = [
  ...buildRuleSeries({
    result: "never-null",
    strict: false,
    names: "row_number rank dense_rank percent_rank cume_dist",
  }),
  buildFunctionRule({ name: "ntile", result: "all-args", strict: true }),
  ...buildRuleSeries({
    result: "maybe-null",
    strict: false,
    names: "lag lead first_value last_value nth_value",
  }),
].map(toWindowRule);

export function listBuiltins(nullability: Nullability): readonly BuiltinCall[] {
  const proof = nullability.kind === "nonnull" ? nullability.proof : null;
  return proof !== null && "builtins" in proof ? proof.builtins : [];
}
