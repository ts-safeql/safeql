import { type ChildProcess, fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { CheckResult, PlaygroundFiles } from "../checker/checker";

export type CheckReply = { readonly result: CheckResult } | { readonly failure: string };

const TIME_LIMIT_SECONDS = 5;
const folder = fileURLToPath(new URL(".", import.meta.url));

/**
 * Runs the checks in a process of their own, one at a time. The SQL comes from a stranger, so that
 * process can't write files or start programs, and it is stopped when a check takes too long.
 */
export class CheckRunner {
  private process: ChildProcess | undefined;
  private last: Promise<unknown> = Promise.resolve();

  run(files: PlaygroundFiles): Promise<CheckReply> {
    const reply = this.last.then(() => this.check(files));
    this.last = reply.catch(() => undefined);
    return reply;
  }

  private async check(files: PlaygroundFiles): Promise<CheckReply> {
    const process = this.process?.connected ? this.process : await this.startProcess();
    const timer = setTimeout(() => process.kill("SIGKILL"), TIME_LIMIT_SECONDS * 1000);
    process.send(files);
    const reply = await waitForReply<CheckReply>(process);
    clearTimeout(timer);
    if (reply) return reply;

    return process.signalCode === "SIGKILL"
      ? { failure: `The check took more than ${TIME_LIMIT_SECONDS} seconds, so it was stopped.` }
      : { failure: "The check stopped before it was done." };
  }

  private async startProcess(): Promise<ChildProcess> {
    this.process = fork(`${folder}check-process.mjs`, {
      env: {},
      execArgv: ["--permission", `--allow-fs-read=${folder}*`],
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });

    if (!(await waitForReply(this.process))) {
      throw new Error("The process of the checks didn't start");
    }

    return this.process;
  }
}

function waitForReply<T>(process: ChildProcess): Promise<T | undefined> {
  return new Promise((resolve) => {
    const finish = (reply?: T) => {
      process.removeAllListeners();
      resolve(reply);
    };

    process.once("message", (reply) => finish(reply as T));
    process.once("exit", () => finish());
  });
}
