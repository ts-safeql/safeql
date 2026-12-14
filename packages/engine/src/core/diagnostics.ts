export type DiagnosticCode = "postgres-error" | "internal";

export interface Diagnostic {
  readonly code: DiagnosticCode;
  readonly message: string;
  readonly position: number | null;
  readonly hint: string | null;
}

export interface DatabaseError {
  readonly code: string | null;
  readonly message: string;
  readonly position: number | null;
  readonly hint: string | null;
}
