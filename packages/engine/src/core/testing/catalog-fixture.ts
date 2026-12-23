import type {
  CastRow,
  CatalogRelation,
  CatalogRelationColumn,
  CatalogSnapshot,
  CatalogType,
  DescribedColumn,
  EngineOptions,
  FunctionRow,
  HostReply,
  HostRequest,
  OperatorRow,
  Oid,
  RenderOptions,
} from "../../index";
import { buildRelationKey } from "../catalog";

export const OID = {
  bool: 16,
  int8: 20,
  int4: 23,
  text: 25,
  json: 114,
  jsonb: 3802,
  int4Array: 1007,
  textArray: 1009,
  varchar: 1043,
  numeric: 1700,
  mood: 50_000,
  moodArray: 50_001,
  email: 50_002,
  member: 60_000,
  team: 60_001,
} as const;

interface BuildCatalogTypeOptions {
  readonly oid: Oid;
  readonly name: string;
  readonly overrides?: Partial<CatalogType>;
}

export function buildCatalogType({
  oid,
  name,
  overrides = {},
}: BuildCatalogTypeOptions): CatalogType {
  return {
    oid,
    schema: "pg_catalog",
    name,
    kind: "base",
    element: 0,
    category: "U",
    preferred: false,
    domainBase: 0,
    domainNotNull: false,
    domainHasDefault: false,
    relation: 0,
    enumLabels: [],
    ...overrides,
  };
}

interface BuildColumnOptions {
  readonly number: number;
  readonly name: string;
  readonly typeOid: Oid;
  readonly notNull?: CatalogRelationColumn["notNull"];
  readonly overrides?: Partial<CatalogRelationColumn>;
}

export function buildColumn({
  number,
  name,
  typeOid,
  notNull = "enforced",
  overrides = {},
}: BuildColumnOptions): CatalogRelationColumn {
  return {
    number,
    name,
    typeOid,
    notNull,
    default: "none",
    identity: "",
    generated: "",
    generation: null,
    ...overrides,
  };
}

interface BuildRelationOptions {
  readonly oid: Oid;
  readonly name: string;
  readonly columns: CatalogRelationColumn[];
  readonly overrides?: Partial<CatalogRelation>;
}

export function buildRelation({
  oid,
  name,
  columns,
  overrides = {},
}: BuildRelationOptions): CatalogRelation {
  return {
    oid,
    schema: "public",
    name,
    kind: "table",
    inheritors: [],
    beforeInsertRowTrigger: false,
    beforeUpdateRowTrigger: false,
    insteadOf: [],
    insertRules: [],
    columns,
    keyIndexes: [],
    foreignKeys: [],
    viewDefinition: null,
    cascadedCheckOption: false,
    ...overrides,
  };
}

const TYPES: readonly CatalogType[] = [
  buildCatalogType({ oid: OID.bool, name: "bool" }),
  buildCatalogType({ oid: OID.int8, name: "int8" }),
  buildCatalogType({ oid: OID.int4, name: "int4" }),
  buildCatalogType({ oid: OID.text, name: "text" }),
  buildCatalogType({ oid: OID.json, name: "json" }),
  buildCatalogType({ oid: OID.jsonb, name: "jsonb" }),
  buildCatalogType({ oid: OID.int4Array, name: "_int4", overrides: { element: OID.int4 } }),
  buildCatalogType({ oid: OID.textArray, name: "_text", overrides: { element: OID.text } }),
  buildCatalogType({ oid: OID.varchar, name: "varchar" }),
  buildCatalogType({ oid: OID.numeric, name: "numeric" }),
  buildCatalogType({
    oid: OID.mood,
    name: "mood",
    overrides: {
      schema: "public",
      kind: "enum",
      enumLabels: ["happy", "sad"],
    },
  }),
  buildCatalogType({
    oid: OID.moodArray,
    name: "_mood",
    overrides: { schema: "public", element: OID.mood },
  }),
  buildCatalogType({
    oid: OID.email,
    name: "email",
    overrides: {
      schema: "public",
      kind: "domain",
      domainBase: OID.text,
      domainNotNull: true,
    },
  }),
];

const RELATIONS: readonly CatalogRelation[] = [
  buildRelation({
    oid: OID.member,
    name: "member",
    columns: [
      buildColumn({ number: 1, name: "id", typeOid: OID.int4 }),
      buildColumn({ number: 2, name: "first_name", typeOid: OID.text }),
      buildColumn({ number: 3, name: "nickname", typeOid: OID.text, notNull: "none" }),
      buildColumn({ number: 4, name: "mood", typeOid: OID.mood, notNull: "none" }),
      buildColumn({ number: 5, name: "email", typeOid: OID.email, notNull: "none" }),
      buildColumn({ number: 6, name: "moods", typeOid: OID.moodArray }),
      buildColumn({ number: 7, name: "pending_id", typeOid: OID.int4, notNull: "not-valid" }),
    ],
  }),
  buildRelation({
    oid: OID.team,
    name: "team",
    columns: [buildColumn({ number: 1, name: "id", typeOid: OID.int4 })],
  }),
];

export const SNAPSHOT: CatalogSnapshot = {
  fingerprint: "fixture",
  serverVersion: 170000,
  searchPath: ["public"],
  searchPathSetting: ["public"],
  user: "postgres",
  hiddenSchemas: new Map(),
  relations: new Map(RELATIONS.map((entry) => [entry.oid, entry])),
  relationsByName: new Map(
    RELATIONS.map((entry) => [buildRelationKey("public", entry.name), entry.oid]),
  ),
  types: new Map(TYPES.map((entry) => [entry.oid, entry])),
  checks: [],
  functions: [],
  operators: [],
  casts: [],
};

interface BuildCatalogOptions {
  readonly fingerprint?: CatalogSnapshot["fingerprint"];
  readonly serverVersion?: CatalogSnapshot["serverVersion"];
  readonly searchPath?: CatalogSnapshot["searchPath"];
  readonly checks?: CatalogSnapshot["checks"];
  readonly functions?: CatalogSnapshot["functions"];
  readonly operators?: CatalogSnapshot["operators"];
  readonly casts?: CatalogSnapshot["casts"];
  readonly relations?: readonly CatalogRelation[];
  readonly types?: readonly CatalogType[];
}

export function buildCatalog({
  relations = [],
  types = [],
  ...overrides
}: BuildCatalogOptions): CatalogSnapshot {
  return {
    ...SNAPSHOT,
    ...overrides,
    relations: new Map([
      ...SNAPSHOT.relations,
      ...relations.map((each) => [each.oid, each] as const),
    ]),
    relationsByName: new Map([
      ...SNAPSHOT.relationsByName,
      ...relations.map((each) => [buildRelationKey(each.schema, each.name), each.oid] as const),
    ]),
    types: new Map([...SNAPSHOT.types, ...types.map((each) => [each.oid, each] as const)]),
  };
}

export const OPTIONS: EngineOptions = { arrayElements: "assume-non-null", checkUnions: false };

export const RENDER_OPTIONS: RenderOptions = {
  overrides: { types: {}, columns: {} },
  fieldTransform: null,
};

interface BuildFunctionRowOptions {
  readonly name: string;
  readonly schema: string;
  readonly oid: Oid;
  readonly args: readonly Oid[];
  readonly result: Oid;
  readonly variadic?: Oid;
}

export function buildFunctionRow(options: BuildFunctionRowOptions): FunctionRow {
  const { name, schema, oid, args, result, variadic = 0 } = options;

  return {
    name,
    schema,
    oid,
    argTypes: args,
    resultType: result,
    variadicType: variadic,
    defaultCount: 0,
    returnsSet: false,
    volatile: false,
    extension: null,
    body: null,
  };
}

interface BuildOperatorRowOptions {
  readonly name: string;
  readonly schema: string;
  readonly oid: Oid;
  readonly left: Oid;
  readonly right: Oid;
  readonly result: Oid;
  readonly immutable?: boolean;
  readonly strict?: boolean;
  readonly extension?: string | null;
  readonly procedureName?: string | null;
  readonly procedureSource?: string | null;
  readonly procedureLanguage?: string | null;
  readonly procedureExtension?: string | null;
}

export function buildOperatorRow(options: BuildOperatorRowOptions): OperatorRow {
  const {
    name,
    schema,
    oid,
    left,
    right,
    result,
    immutable = false,
    strict = false,
    extension = null,
    procedureName = null,
    procedureSource = null,
    procedureLanguage = null,
    procedureExtension = null,
  } = options;
  return {
    name,
    schema,
    oid,
    leftType: left,
    rightType: right,
    resultType: result,
    volatile: false,
    immutable,
    strict,
    extension,
    procedureName,
    procedureSource,
    procedureLanguage,
    procedureExtension,
  };
}

interface BuildCastRowOptions {
  readonly source: Oid;
  readonly target: Oid;
  readonly context: string;
  readonly method?: string;
  readonly oid?: Oid;
  readonly functionOid?: Oid;
  readonly strict?: boolean;
}

export function buildCastRow(options: BuildCastRowOptions): CastRow {
  const {
    source,
    target,
    context,
    method = "b",
    oid = 0,
    functionOid = 0,
    strict = true,
  } = options;

  return {
    sourceType: source,
    targetType: target,
    context,
    method,
    oid,
    functionOid,
    strict,
  };
}

export function buildComputedColumn(name: string, typeOid: Oid): DescribedColumn {
  return { name, typeOid, tableOid: 0, columnNumber: 0 };
}

interface BuildStoredColumnOptions {
  readonly name: string;
  readonly typeOid: Oid;
  readonly table: Oid;
  readonly columnNumber: number;
}

export function buildStoredColumn({
  name,
  typeOid,
  table,
  columnNumber,
}: BuildStoredColumnOptions): DescribedColumn {
  return { name, typeOid, tableOid: table, columnNumber };
}

export function buildDescribedReply(...columns: DescribedColumn[]): HostReply {
  return { kind: "described", params: [], columns };
}

export function buildDescribeRequest(id: string, sql: string): HostRequest {
  return { id, sql };
}

export function buildDescribeRequests(texts: readonly string[], tag: string): HostRequest[] {
  return texts.map((text, index) => buildDescribeRequest(`${tag}:${index}`, `${text}\n/*${tag}*/`));
}
