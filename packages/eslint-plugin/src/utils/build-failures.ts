import type { DatabaseBuilder } from "@ts-safeql/plugin-utils";
import { SourceSnapshot } from "./source-snapshot";

type Failure = Readonly<{ error: unknown; snapshot: SourceSnapshot; failedAt: number }>;

type BuildParams<T> = Readonly<{
  key: string;
  builder: DatabaseBuilder;
  build: () => Promise<T>;
}>;

export class BuildFailures {
  private readonly failures = new Map<string, Failure>();

  async run<T>({ key, builder, build }: BuildParams<T>): Promise<T> {
    const known = this.failures.get(key);

    if (known !== undefined && isCurrent(known)) {
      throw known.error;
    }

    const startedAt = Date.now();

    try {
      return await build();
    } catch (error) {
      const sources = findSources(error);

      if (sources !== undefined) {
        const snapshot = new SourceSnapshot({ builder, sources, startedAt });
        this.failures.set(key, { error, snapshot, failedAt: Date.now() });
      }

      throw error;
    }
  }
}

const ONE_MINUTE = 60_000;

function isCurrent({ snapshot, failedAt }: Failure): boolean {
  return Date.now() - failedAt < ONE_MINUTE && !snapshot.hasChanged();
}

function findSources(error: unknown): unknown {
  if (!(error instanceof Error)) {
    return undefined;
  }

  return "sources" in error ? error.sources : findSources(error.cause);
}
