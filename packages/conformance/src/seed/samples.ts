import { quoteLiteral } from "../sql-text.ts";

export type ValueSet = "full" | "finite";

export interface ColumnType {
  readonly type: string;
  readonly category: string;
  readonly kind: string;
  readonly base: string;
  readonly isArray: boolean;
  readonly element: string;
  readonly labels: readonly string[];
}

export function listScalarLiterals(column: ColumnType, valueSet: ValueSet): string[] {
  const literals = listTypeLiterals(column);

  return valueSet === "finite" && column.kind !== "e"
    ? literals.filter((v) => !NON_FINITE_LITERALS.includes(v))
    : [...literals];
}

export const NULL_VALUE = "NULL";

export const SHAPED_TEXT = ["'a@b.co'", "'123-456-7890'", "'ABC-123'"];

export function toCastLiterals(type: string, literals: readonly string[]): string[] {
  return literals.map((literal) => `${literal}::${type}`);
}

export function buildArrayValues(column: ColumnType, values: readonly string[]): string[] {
  const filled = [values.slice(0, 1), values];
  const lists = [[], ...filled, ...filled.map((list) => [...list, NULL_VALUE]), [NULL_VALUE]];
  const arrays = new Set(lists.map((list) => `array[${list.join(", ")}]`));
  return [...arrays].map((array) => `${array}::${column.element}[]::${column.type}`);
}

export function buildCompositeValues(type: string, rows: readonly (readonly string[])[]): string[] {
  return [...new Set(rows.map((row) => `row(${row.join(", ")})::${type}`))];
}

export function buildFreshLiteral(column: ColumnType, n: number): string | undefined {
  if (column.isArray || column.kind === "e") {
    return undefined;
  }

  const build = FRESH_BY_CATEGORY[column.category] ?? FRESH_BY_BASE[column.base];
  return build === undefined ? undefined : `${build(n)}::${column.type}`;
}

type BuildFresh = (n: number) => string;

const FRESH_BY_CATEGORY: Readonly<Record<string, BuildFresh>> = {
  N: (n) => String(100 + n),
  S: (n) => `'z${n.toString(36)}'`,
  D: (n) => `(timestamptz '1990-01-01 00:00+00' + ${n} * interval '1 day 1 second')`,
  I: (n) => `'2001:db8:ffff::${formatHex(n >>> 16, 1)}:${formatHex(n & 0xffff, 1)}'`,
};

const FRESH_BY_BASE: Readonly<Record<string, BuildFresh>> = {
  uuid: (n) => `'f0000000-0000-4000-8000-${formatHex(n, 12)}'`,
  macaddr: (n) => `'06:00:00:${formatBytes(n)}'`,
  macaddr8: (n) => `'06:00:00:00:00:${formatBytes(n)}'`,
};

function formatHex(n: number, width: number): string {
  return n.toString(16).padStart(width, "0");
}

function formatBytes(n: number): string {
  return (formatHex(n % 2 ** 24, 6).match(/../g) ?? []).join(":");
}

function listTypeLiterals(column: ColumnType): readonly string[] {
  switch (column.kind) {
    case "e":
      return column.labels.map(quoteLiteral);
    case "r":
      return RANGES;
    case "m":
      return MULTIRANGES;
    default:
      return BY_BASE[column.base] ?? BY_CATEGORY[column.category] ?? ANY_TYPE;
  }
}

const NON_FINITE_LITERALS: readonly string[] = ["'NaN'", "'infinity'", "'-infinity'"];

const RANGES = [
  "'empty'",
  "'(,)'",
  "'[0,10)'",
  "'(-5,5]'",
  "'[1.5,2.5)'",
  "'[2000-01-01,2000-12-31)'",
  "'(,2000-01-01 12:00]'",
];

const MULTIRANGES = [
  "'{}'",
  "'{(,)}'",
  "'{[0,10), [20,30)}'",
  "'{[1.5,2.5)}'",
  "'{[2000-01-01,2000-02-01), [2000-03-01,)}'",
];

const BY_CATEGORY: Readonly<Record<string, readonly string[]>> = {
  N: ["1", "0", "7"],
  S: ["'x'", "''", "'X'", "' x '", "'NULL'", "'ü'"],
  B: ["false", "true"],
  D: [
    "'epoch'",
    "'2000-02-29 23:59:59.999999'",
    "'0044-03-15 12:00 BC'",
    "'-infinity'",
    "'infinity'",
  ],
  T: ["'00:00:00'", "'-1 day +02:03'", "'P1Y2M3DT4H5M6.5S'", "'-infinity'", "'infinity'"],
  I: [
    "'192.0.2.1'",
    "'203.0.113.7/24'",
    "'198.51.100.0/24'",
    "'255.255.255.255'",
    "'2001:db8::1'",
    "'2001:db8:abcd::/48'",
    "'::'",
  ],
  V: ["''", "'1'", "'0000'", "'10110'"],
};

const INTEGERS = ["1", "0", "5"];

const FLOATS = ["0", "'-0'", "'0.1'", "'2.5e10'", "'NaN'", "'infinity'"];

const JSON_DOCUMENTS = [
  "'{}'",
  "'[]'",
  "'null'",
  `'""'`,
  "'0'",
  "'false'",
  `'{"k": [null, 1.5, "s"]}'`,
  "'[{}]'",
];

const ISN_CODES = [
  "'1-55860-832-X'",
  "'979-10-405-4321-3'",
  "'M-2345-6789-9'",
  "'979-0-2345-6789-9'",
  "'0378-5955'",
  "'977-0378-595-00-2'",
  "'4006381333931'",
  "'036000291452'",
];

const BY_BASE: Readonly<Record<string, readonly string[]>> = {
  int2: INTEGERS,
  int4: [...INTEGERS, "'70000'"],
  int8: [...INTEGERS, "'70000'", "'5000000000'"],
  numeric: ["0", "'0.5'", "'123456789.123456789'", "'NaN'", "'infinity'"],
  float4: FLOATS,
  float8: FLOATS,
  money: ["0", "'-1.5'", "'1234.56'"],
  oid: ["1", "0", "'3000000000'"],
  char: ["'x'", "''"],
  bytea: ["'\\x'", "'\\xdeadbeef'", "'\\000'"],
  date: ["'epoch'", "'2000-02-29'", "'0044-03-15 BC'", "'-infinity'", "'infinity'"],
  time: ["'allballs'", "'04:05:06.789'", "'23:59:59.999999'", "'24:00:00'"],
  timetz: ["'00:00:00+1559'", "'04:05:06.789-08'", "'24:00:00-1559'"],
  point: ["'(0,0)'", "'(-1.5,2.25)'"],
  line: ["'{0,1,-3}'", "'[(0,0),(1,2)]'"],
  lseg: ["'((0,0),(3,4))'"],
  box: ["'(3,4),(0,0)'", "'(2,2),(2,2)'"],
  path: ["'[(0,0),(3,0),(3,4)]'", "'((0,0),(3,0),(3,4))'"],
  polygon: ["'((0,0),(3,0),(3,4))'", "'((1,1))'"],
  circle: ["'<(0,0),5>'", "'((1,1),0)'"],
  macaddr: ["'00:00:5e:00:53:01'", "'00-00-00-00-00-00'", "'ff:ff:ff:ff:ff:ff'"],
  macaddr8: ["'00:00:5e:ef:10:00:00:01'", "'00:00:5e:00:53:01'", "'ff:ff:ff:ff:ff:ff:ff:ff'"],
  tsvector: ["''", "'a fat cat'", "'fat:2,4 cat:3B'"],
  tsquery: ["'fat & rat'", "'!cat'", "'super:*'"],
  uuid: [
    "'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11'",
    "'00000000-0000-0000-0000-000000000000'",
    "'ffffffff-ffff-ffff-ffff-ffffffffffff'",
  ],
  xml: ["'<a/>'", "'text only'", `'<?xml version="1.0"?><book><title>Manual</title></book>'`],
  json: JSON_DOCUMENTS,
  jsonb: JSON_DOCUMENTS,
  jsonpath: ["'$'", "'$.a[*] ? (@ > 1)'", "'strict $.k'"],
  pg_lsn: ["'0/0'", "'16/B374D848'", "'1/0'"],
  hstore: ["''", "'k=>v'", "'k=>NULL'", `'"with space"=>"", x=>y'`],
  ltree: ["'Top'", "'Top.Science.Astronomy'"],
  cube: ["'0'", "'(1,2,3)'", "'[(0,0),(1,1)]'", "'(-1),(1)'", "'(6378168, 0, 0)'"],
  seg: ["'5.0'", "'~5.0'", "'<0'", "'5(+-)0.3'", "'.. 0'", "'-1 .. 1'"],
  isbn: ISN_CODES,
  isbn13: ISN_CODES,
  ismn: ISN_CODES,
  ismn13: ISN_CODES,
  issn: ISN_CODES,
  issn13: ISN_CODES,
  ean13: ISN_CODES,
  upc: ISN_CODES,
};

const ANY_TYPE = ["'0'", "'x'"];
