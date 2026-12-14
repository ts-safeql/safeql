import type { DatabaseError, Diagnostic } from "./diagnostics";
import type { Column, Rendered } from "../render/render";

/** Keeps "unknown" apart from "no": an unresolved TypeScript type proves nothing about null. */
export type TypeScriptNullable = "yes" | "no" | "unknown";

/** Carries a parameter's TypeScript type, for parameters Postgres cannot type alone. */
export type ParameterTypeFacts = Readonly<{
  index: number;
  pgType: string | null;
  nullable: TypeScriptNullable;
}>;

type SourceSpan = Readonly<{ start: number; end: number; text: string }>;

/** Maps the SQL sent to Postgres back to the source, so diagnostics point at what was written. */
export type QuerySourceMapEntry = Readonly<{
  original: SourceSpan;
  generated: SourceSpan;
  offset: number;
}>;

/** Carries one query and its source-side facts, so the engine never reads source code. */
export interface QueryUnit {
  readonly id: string;
  readonly sql: string;
  readonly params: readonly ParameterTypeFacts[];
  readonly sourcemaps: readonly QuerySourceMapEntry[];
}

/** Chooses whether array elements count as non-null, since Postgres does not record it. */
export type ArrayElementPolicy = "assume-non-null" | "strict";

/** Holds the only user settings inference reads; rendering settings live in RenderOptions. */
export interface EngineOptions {
  readonly arrayElements: ArrayElementPolicy;
  readonly checkUnions: boolean;
}

/** Asks the host to describe one statement, so the engine core does no I/O. */
export type HostRequest = Readonly<{ id: string; sql: string; purpose: "main" | "expressions" }>;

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
  | { kind: "error"; error: DatabaseError }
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
  readonly kind: StatementKind;
  readonly calls: readonly ResolvedCall[];
  readonly columns: readonly Column[] | null;
  readonly params: readonly Readonly<{ index: number; oid: Oid }>[];
  readonly diagnostics: readonly Diagnostic[];
}

/** Reports one unit's result: typed columns and their rendered type, or its diagnostics. */
export type UnitOutcome = Readonly<
  | { id: string; kind: "ok"; analysis: QueryAnalysis; rendered: Rendered }
  | { id: string; kind: "diagnostics"; diagnostics: readonly Diagnostic[] }
>;
