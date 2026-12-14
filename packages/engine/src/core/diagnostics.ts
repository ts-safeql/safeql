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

export function buildPostgresError(error: DatabaseError): Diagnostic {
  const { message, position, hint } = error;
  return { code: "postgres-error", message, position, hint };
}

export function buildInternalError(message: string): Diagnostic {
  return { code: "internal", message, position: null, hint: null };
}
