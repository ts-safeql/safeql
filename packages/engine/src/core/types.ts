import type { DatabaseError, Diagnostic } from "./diagnostics";
import type { Column, Rendered } from "../render/render";

/** Keeps "unknown" apart from "no": an unresolved TypeScript type proves nothing about null. */
export type TypeScriptNullable = "yes" | "no" | "unknown";

/** Lists the strings a parameter can hold, so Postgres can check each one against the type it expects. */
export type ParameterValues = Readonly<{ oneOf: readonly string[]; isList: boolean }>;

/** Says what a parameter's TypeScript type allows, which Postgres cannot know. */
export type ParameterTypeFacts = Readonly<{
  index: number;
  nullable: TypeScriptNullable;
  /** The expression as written, so two parameters with the same source hold the same value. */
  source?: string;
  values?: ParameterValues;
  /** Marks a string, or a list of strings. A driver that sends it without a type can also use it as a `uuid`. */
  string?: Readonly<{ isList: boolean }>;
}>;

type SourceSpan = Readonly<{ start: number; end: number; text: string }>;

/** Maps the SQL sent to Postgres back to the source, so diagnostics point at what was written. */
export type QuerySourceMapEntry = Readonly<{
  original: SourceSpan;
  generated: SourceSpan;
}>;

interface SentQuery {
  readonly sql: string;
  readonly params: readonly ParameterTypeFacts[];
  readonly sourcemaps: readonly QuerySourceMapEntry[];
}

/** Carries one query and its source-side facts, so the engine never reads source code. */
export interface QueryUnit {
  readonly id: string;
  readonly sql: string;
  readonly params: readonly ParameterTypeFacts[];
  readonly sourcemaps: readonly QuerySourceMapEntry[];
  /** Holds the query as the driver sends it, when `sql` declares types only to check values. Its result is the one the driver returns. */
  readonly sent?: SentQuery;
}

/** Chooses whether array elements count as non-null, since Postgres does not record it. */
export type ArrayElementPolicy = "assume-non-null" | "strict";

/** The TypeScript type of a parameter that Postgres can read as a type other than text. */
export type StringType = "string" | "string[]";

/** Holds the only user settings inference reads; rendering settings live in RenderOptions. */
export interface EngineOptions {
  readonly arrayElements: ArrayElementPolicy;
  readonly checkUnions: boolean;
  /** Lists for each overridden type the string types its override takes. */
  readonly stringOverrides: Readonly<Record<string, readonly StringType[]>>;
}

/** Asks the host to describe one statement, so the engine core does no I/O. */
export type HostRequest = Readonly<{ id: string; sql: string }>;

/** Identifies a Postgres type, table or function, and keys every catalog row. */
export type Oid = number;

/** Describes a result column as Postgres reports it, before inference adds nullability. */
export type DescribedColumn = Readonly<{
  name: string;
  typeOid: Oid;
  tableOid: Oid;
  columnNumber: number;
}>;

/** Brings a describe back as plain data, so the engine core runs in tests without a database. */
export type HostReply = Readonly<
  | { kind: "described"; params: readonly Oid[]; columns: readonly DescribedColumn[] | null }
  | { kind: "error"; error: DatabaseError; isTransient?: boolean }
>;

/** Holds the host's replies by request id, so the analysis finds the answer to each request. */
export type HostReplies = ReadonlyMap<string, HostReply>;

/** Names the statement's kind, since RETURNING columns and write checks depend on it. */
export type StatementKind = "select" | "insert" | "update" | "delete" | "command";

export interface ResolvedCall {
  readonly location: number;
  readonly id: Oid | null;
  readonly kind: "aggregate" | "window-aggregate" | "window" | "json";
  readonly levelsUp?: number;
}

/** Holds what the engine inferred for one statement before rendering, so callers can render it. */
export interface QueryAnalysis {
  readonly kind: StatementKind | "merge";
  readonly calls: readonly ResolvedCall[];
  readonly columns: readonly Column[] | null;
  readonly params: readonly Readonly<{ index: number; oid: Oid }>[];
  readonly diagnostics: readonly Diagnostic[];
  /** Lists the system views whose definitions the analysis needs first. Until they are read, their columns are nullable. */
  readonly unreadViews: readonly Oid[];
}

/** Reports one unit's result: typed columns and their rendered type, or its diagnostics. */
export type UnitOutcome = Readonly<
  | { id: string; kind: "ok"; analysis: QueryAnalysis; rendered: Rendered }
  | { id: string; kind: "diagnostics"; diagnostics: readonly Diagnostic[] }
>;
