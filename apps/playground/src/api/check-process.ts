import dgram from "node:dgram";
import { Socket } from "node:net";
import { PlaygroundChecker, type PlaygroundFiles } from "../checker/checker";
import type { CheckReply } from "./check-runner";

/** PGlite evaluates the JavaScript in an extension file, and SQL can write such a file. */
globalThis.eval = () => {
  throw new Error("The API doesn't run code");
};

/** The check is local, so nothing it runs has a reason to reach the network. Shut the door. */
const refuseNetwork = () => {
  throw new Error("The API doesn't make network calls");
};

globalThis.fetch = refuseNetwork as typeof fetch;
Socket.prototype.connect = refuseNetwork as typeof Socket.prototype.connect;
dgram.createSocket = refuseNetwork as typeof dgram.createSocket;

const MAX_QUERIES = 100;

const checker = new PlaygroundChecker({ canRunCode: false, maxQueries: MAX_QUERIES });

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
