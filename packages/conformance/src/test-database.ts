import { ConformanceServerHandle, type ThrowawayDatabaseHandle } from "./db.ts";

export const SERVER_URL = process.env.CONFORMANCE_DATABASE_URL;

type RunWithSetupDatabaseOptions<T> = {
  name: string;
  setup: string;
  use: (db: ThrowawayDatabaseHandle) => Promise<T>;
};

export async function runWithSetupDatabase<T>({
  name,
  setup,
  use,
}: RunWithSetupDatabaseOptions<T>): Promise<T> {
  const server = ConformanceServerHandle.open({
    url: SERVER_URL ?? "",
    env: process.env,
    poolSize: 1,
  });

  try {
    return await server.runWithThrowawayDatabase({
      label: name,
      use: async (db) => {
        const outcome = await db.runSetup(setup);

        if (outcome.kind !== "ready") {
          throw new Error(outcome.message);
        }

        return await use(db);
      },
    });
  } finally {
    await server.close();
  }
}
