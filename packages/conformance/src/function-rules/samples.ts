export const SAMPLE_SEQUENCE = "rule_sample_sequence";
export const SAMPLE_ENUM = "rule_sample_mood";

export function toNullLiteral(type: string): string | null {
  return type === "record" ? null : `NULL::${NULL_TYPES[type] ?? type}`;
}

type ResolveArgumentSamplesOptions = { fn: string; position: number; type: string };

export function resolveArgumentSamples({
  fn,
  position,
  type,
}: ResolveArgumentSamplesOptions): readonly string[] {
  const samples = FUNCTION_SAMPLES[fn]?.[position];
  const typed = samples !== undefined && isSamplesByType(samples) ? samples[type] : samples;
  return typed ?? TYPE_SAMPLES[type] ?? [];
}

type ArgumentSamples = readonly string[] | Readonly<Record<string, readonly string[]>>;

function isSamplesByType(
  samples: ArgumentSamples,
): samples is Readonly<Record<string, readonly string[]>> {
  return !Array.isArray(samples);
}

const NULL_TYPES: Readonly<Record<string, string>> = {
  anyrange: "int4range",
  anymultirange: "int4multirange",
  anyarray: "int4[]",
  anycompatiblearray: "int4[]",
  anyelement: "int4",
  anycompatible: "int4",
  anynonarray: "int4",
  anyenum: SAMPLE_ENUM,
  any: "text",
  _text: "text[]",
};

const TYPE_SAMPLES: Readonly<Record<string, readonly string[]>> = {
  text: ["''", "'a'", "'A b,c'", "'2020-01-01'"],
  bpchar: ["''::bpchar", "'a '::bpchar"],
  name: ["'a'::name"],
  int2: ["0::int2", "1::int2", "-1::int2"],
  int4: ["0", "1", "-1", "2", "2147483647"],
  int8: ["0::int8", "1::int8", "-1::int8", "9223372036854775807::int8"],
  numeric: ["0::numeric", "1.5::numeric", "'NaN'::numeric", "-2::numeric", "'Infinity'::numeric"],
  float4: ["0::float4", "'NaN'::float4", "'Infinity'::float4", "-1::float4"],
  float8: ["0::float8", "1.5::float8", "'NaN'::float8", "'Infinity'::float8", "-1::float8"],
  bool: ["true", "false"],
  date: ["'2020-01-01'::date", "'infinity'::date"],
  time: ["'00:00'::time", "'24:00'::time"],
  timetz: ["'00:00+02'::timetz", "'12:30-05'::timetz"],
  timestamp: ["'2020-01-01'::timestamp", "'infinity'::timestamp", "'-infinity'::timestamp"],
  timestamptz: ["'2020-01-01'::timestamptz", "'infinity'::timestamptz", "'-infinity'::timestamptz"],
  interval: ["'0'::interval", "'1 day'::interval", "'-1 mon'::interval", "'infinity'::interval"],
  bytea: ["'\\x'::bytea", "'\\x01'::bytea", "'\\x00ff'::bytea"],
  bit: ["B'1'::bit", "B'101'::bit(3)"],
  varbit: ["B''::varbit", "B'101'::varbit"],
  uuid: ["'00000000-0000-0000-0000-000000000001'::uuid"],
  money: ["'0'::money", "'1.50'::money"],
  json: ["'{}'::json", "'null'::json", "'[1]'::json", "'{\"a\":1}'::json", "'[]'::json"],
  jsonb: ["'{}'::jsonb", "'null'::jsonb", "'[1]'::jsonb", "'{\"a\":null}'::jsonb", "'[]'::jsonb"],
  jsonpath: ["'$'::jsonpath", "'$[*]'::jsonpath", "'strict $.a'::jsonpath"],
  xml: ["'<a>x</a>'::xml", "'<b/>'::xml"],
  tsvector: ["''::tsvector", "'a b'::tsvector"],
  tsquery: ["''::tsquery", "'a & b'::tsquery", "'!a'::tsquery"],
  inet: ["'127.0.0.1'::inet", "'10.0.0.1/8'::inet", "'::1'::inet"],
  cidr: ["'10.0.0.0/8'::cidr", "'::1/128'::cidr"],
  macaddr: ["'08:00:2b:01:02:03'::macaddr"],
  macaddr8: ["'08:00:2b:01:02:03:04:05'::macaddr8"],
  int4range: ["'empty'::int4range", "'(,)'::int4range", "'[1,2)'::int4range"],
  int8range: ["'empty'::int8range", "'(,)'::int8range", "'[1,2)'::int8range"],
  numrange: ["'empty'::numrange", "'(,)'::numrange", "'[1,2.5)'::numrange"],
  daterange: ["'empty'::daterange", "'(,)'::daterange", "'[2020-01-01,2020-01-03)'::daterange"],
  tsrange: ["'empty'::tsrange", "'(,)'::tsrange", "'[2020-01-01,2020-01-03)'::tsrange"],
  tstzrange: ["'empty'::tstzrange", "'(,)'::tstzrange", "'[2020-01-01,2020-01-03)'::tstzrange"],
  point: ["'(0,0)'::point", "'(1,2)'::point", "'(NaN,Infinity)'::point"],
  line: ["'{1,-1,0}'::line", "'{0,1,2}'::line"],
  lseg: ["'[(0,0),(1,1)]'::lseg", "'[(0,0),(0,0)]'::lseg"],
  path: ["'[(0,0),(1,1)]'::path", "'((0,0))'::path", "'[(0,0)]'::path"],
  box: ["'((0,0),(1,1))'::box", "'((0,0),(0,0))'::box"],
  circle: ["'<(0,0),1>'::circle", "'<(0,0),0>'::circle"],
  polygon: ["'((0,0),(1,1),(1,0))'::polygon", "'((0,0))'::polygon"],
  regconfig: ["'simple'::regconfig", "'english'::regconfig"],
  regclass: [`'${SAMPLE_SEQUENCE}'::regclass`],
  char: ["'A'", "'d'"],
  oid: ["'1'::oid"],
  oid8: ["'1'::oid8"],
  oidvector: ["''::oidvector", "'1 2'::oidvector"],
  tid: ["'(0,1)'::tid"],
  pg_lsn: ["'0/0'::pg_lsn", "'0/16'::pg_lsn"],
  aclitem: ["'=r/pg_monitor'::aclitem"],
  cid: ["'3'::cid"],
  xid: ["'3'::xid"],
  xid8: ["'3'::xid8"],
  pg_snapshot: ["'10:20:10,14'::pg_snapshot", "pg_current_snapshot()"],
  record: ["row(1)", "row(null::int4)", "row()"],
  anyrange: ["'empty'::int4range", "'(,)'::int4range", "'[1,2)'::int4range"],
  anymultirange: ["'{}'::int4multirange", "'{[1,2)}'::int4multirange", "'{(,)}'::int4multirange"],
  anyarray: ["'{}'::int4[]", "'{1}'::int4[]", "'{NULL}'::int4[]", "'{1,NULL}'::int4[]"],
  anycompatiblearray: ["'{}'::int4[]", "'{1}'::int4[]", "'{NULL}'::int4[]"],
  anyelement: ["1", "'a'::text", "'{}'::int4[]"],
  anycompatible: ["1", "2"],
  anynonarray: ["1", "'a'::text"],
  anyenum: [`'sad'::${SAMPLE_ENUM}`, `'calm'::${SAMPLE_ENUM}`],
  any: ["1", "'a'::text", "true", "'{}'::jsonb"],
  _text: ["'{}'::text[]", "'{a}'::text[]", "'{NULL}'::text[]", "'{a,b}'::text[]"],
  _aclitem: ["'{}'::aclitem[]", "'{=r/pg_monitor}'::aclitem[]"],
  _char: ["'{a,b}'", "'{}'"],
  _float4: ["'{0.1,0.2,0.4,1}'::float4[]"],
  _int4: ["'{}'::int4[]", "'{0}'::int4[]", "'{2}'::int4[]", "'{2,3}'::int4[]"],
};

const SMALL_COUNTS = ["0", "1", "3", "-1"];
const RANGE_BOUNDS = { 2: ["'[]'", "'[)'", "'()'"] };
const ZONES = ["'UTC'", "'Europe/Berlin'"];

const MOMENT_PARTS = {
  0: ["2024", "-1"],
  1: ["1", "12"],
  2: ["1", "31"],
  3: ["0", "23"],
  4: ["0"],
  5: ["0", "59.5"],
};

const ENCODINGS = ["'UTF8'::name", "'LATIN1'::name"];
const NORMAL_FORMS = ["'NFC'", "'NFKD'"];
const HEADLINE_OPTIONS = { text: ["''", "'MaxWords=5, MinWords=1'"] };
const XPATHS = ["'/a/text()'", "'/c'"];
const FIELDS = ["'day'", "'year'", "'epoch'", "'millennium'"];

const FUNCTION_SAMPLES: Readonly<Record<string, Readonly<Record<number, ArgumentSamples>>>> = {
  to_char: { 1: ["''", "'FM9'", "'YYYY'", "'999'", "'HH24:MI'", "'TH'"] },
  date_trunc: { 0: FIELDS, 2: ZONES },
  date_part: { 0: FIELDS },
  extract: { 0: FIELDS },
  timezone: { 0: { text: ZONES } },
  make_timestamp: MOMENT_PARTS,
  make_timestamptz: { ...MOMENT_PARTS, 6: ZONES },
  date_add: { 2: ZONES },
  date_subtract: { 2: ZONES },
  convert_to: { 1: ENCODINGS },
  convert_from: { 0: ["'\\x'::bytea", "'\\x61'::bytea"], 1: ENCODINGS },
  convert: { 0: ["'\\x'::bytea", "'\\x61'::bytea"], 1: ENCODINGS, 2: ENCODINGS },
  normalize: { 1: NORMAL_FORMS },
  is_normalized: { 1: NORMAL_FORMS },
  encode: { 1: ["'hex'", "'base64'", "'escape'"] },
  decode: { 0: ["''", "'01'", "'00ff'"], 1: ["'hex'"] },
  chr: { 0: ["1", "65", "8364"] },
  repeat: { 1: SMALL_COUNTS },
  lpad: { 1: SMALL_COUNTS },
  rpad: { 1: SMALL_COUNTS },
  split_part: { 2: ["1", "2", "-1"] },
  regexp_replace: {
    3: { text: ["'g'", "''", "'i'"], int4: ["1", "2"] },
    4: { int4: ["0", "1"] },
    5: { text: ["'g'", "''"] },
  },
  to_timestamp: { 0: { text: ["'2020-01-01'", "''"] }, 1: ["'YYYY-MM-DD'", "''"] },
  to_date: { 0: ["'2020-01-01'", "''"], 1: ["'YYYY-MM-DD'", "''"] },
  length: { 1: ["'UTF8'"] },
  generate_series: {
    0: {
      int4: ["1", "-1"],
      int8: ["1", "-1"],
      numeric: ["1", "1.5"],
      timestamp: ["'2020-01-01'"],
      timestamptz: ["'2020-01-01'"],
    },
    1: {
      int4: ["3", "-2"],
      int8: ["3", "-2"],
      numeric: ["3", "-2"],
      timestamp: ["'2020-01-03'"],
      timestamptz: ["'2020-01-03'"],
    },
    2: { int4: ["1", "-1"], int8: ["1", "-1"], numeric: ["1", "-0.5"], interval: ["'1 day'"] },
    3: ["'UTC'"],
  },
  generate_subscripts: { 1: ["1", "2"] },
  json_array_elements: { 0: ["'[]'", "'[1]'", "'[null]'"] },
  jsonb_array_elements: { 0: ["'[]'", "'[1]'", "'[null]'"] },
  current_setting: { 0: ["'search_path'", "'no.such_setting'"] },
  set_config: { 0: ["'app.sample'"] },
  pg_sleep: { 0: ["0"] },
  pg_sleep_for: { 0: ["'0'::interval"] },
  pg_sleep_until: { 0: ["'2020-01-01'::timestamptz"] },
  pg_size_bytes: { 0: ["'1'", "'10 MB'"] },
  pg_input_is_valid: { 1: ["'integer'", "'jsonb'"] },
  ts_headline: { 2: HEADLINE_OPTIONS, 3: HEADLINE_OPTIONS },
  ts_rewrite: { 1: { text: ["'select ''a''::tsquery, ''b''::tsquery'"] } },
  xpath: { 0: XPATHS },
  xpath_exists: { 0: XPATHS },
  xmlexists: { 0: XPATHS },
  nextval: { 0: [`'${SAMPLE_SEQUENCE}'`] },
  int4range: RANGE_BOUNDS,
  int8range: RANGE_BOUNDS,
  numrange: RANGE_BOUNDS,
  daterange: RANGE_BOUNDS,
  tsrange: RANGE_BOUNDS,
  tstzrange: RANGE_BOUNDS,
};
