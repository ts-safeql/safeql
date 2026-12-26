import type { BuildAnswer, BuildJob } from "./build-process";
import { DatabaseBuilder } from "./database-builder";

process.on("disconnect", () => process.exit());

process.once("message", async (job: BuildJob) => {
  process.send?.(await runJob(job));
});

async function runJob(job: BuildJob): Promise<BuildAnswer> {
  try {
    await new DatabaseBuilder(job).build();
    return {};
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { error: message };
  }
}
