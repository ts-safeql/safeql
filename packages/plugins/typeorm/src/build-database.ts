import type { BuildAnswer, BuildJob } from "./build-process";
import { DatabaseBuilder } from "./database-builder";

process.on("uncaughtException", () => {});
process.on("disconnect", () => process.exit());

process.once("message", async (job: BuildJob) => {
  process.send?.(await runJob(job));
});

async function runJob(job: BuildJob): Promise<BuildAnswer> {
  let builder: DatabaseBuilder | undefined;

  try {
    builder = new DatabaseBuilder(job);
    return { sources: await builder.build() };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { error: message, failedSources: builder?.describeSources() };
  }
}
