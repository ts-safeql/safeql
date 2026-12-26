import type { FatalError } from "../workers/check-sql.messages";

export class FatalWorkerError extends Error {
  constructor(
    readonly fatal: FatalError,
    options?: ErrorOptions,
  ) {
    super(fatal.message, options);
  }
}

export async function runWithFatalError<T>(
  work: () => Promise<T>,
  fatal: (error: unknown) => FatalError,
): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw error instanceof FatalWorkerError
      ? error
      : new FatalWorkerError(fatal(error), { cause: error });
  }
}
