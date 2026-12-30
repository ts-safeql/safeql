import { PlaygroundChecker, type PlaygroundFiles } from "../checker/checker";
import type { CheckReply } from "./check-runner";

/** PGlite evaluates the JavaScript in an extension file, and SQL can write such a file. */
globalThis.eval = () => {
  throw new Error("The API doesn't run code");
};

const checker = new PlaygroundChecker({ canRunCode: false });

process.on("disconnect", () => process.exit());

process.on("message", async (files: PlaygroundFiles) => {
  process.send!(await check(files));
});

process.send!(await check({ schema: "", code: "sql`SELECT 1`" }));

async function check(files: PlaygroundFiles): Promise<CheckReply> {
  try {
    return { result: await checker.check(files) };
  } catch (error) {
    return { failure: error instanceof Error ? error.message : String(error) };
  }
}
