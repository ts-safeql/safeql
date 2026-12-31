import { PlaygroundChecker, type PlaygroundFiles } from "../checker/checker";
import type { CheckReply } from "./check-runner";

const MAX_REPLY_LENGTH = 1_000_000;
const checker = new PlaygroundChecker({ isRestricted: true });

process.on("disconnect", () => process.exit());

process.on("message", async (files: PlaygroundFiles) => {
  process.send!(await check(files));
});

process.send!(await check({ schema: "", code: "sql`SELECT 1`" }));

async function check(files: PlaygroundFiles): Promise<CheckReply> {
  try {
    const reply = { result: await checker.check(files) };
    const isTooLong = JSON.stringify(reply).length > MAX_REPLY_LENGTH;
    return isTooLong ? { failure: "The check found too much to show." } : reply;
  } catch (error) {
    return { failure: error instanceof Error ? error.message : String(error) };
  }
}
