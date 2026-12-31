import { PlaygroundChecker, type PlaygroundFiles } from "../checker/checker";
import type { CheckReply } from "./check-runner";

const MAX_REPLY_LENGTH = 1_000_000;
const checker = new PlaygroundChecker({ isRestricted: true });

process.on("disconnect", () => process.exit());

process.on("message", async (files: PlaygroundFiles) => {
  const reply = await check(files);
  const isTooLong = JSON.stringify(reply).length > MAX_REPLY_LENGTH;
  process.send!(isTooLong ? { failure: "The check found too much to show." } : reply);
});

await checker.prepare();
process.send!("ready");

async function check(files: PlaygroundFiles): Promise<CheckReply> {
  try {
    return { result: await checker.check(files) };
  } catch (error) {
    return { failure: error instanceof Error ? error.message : String(error) };
  }
}
