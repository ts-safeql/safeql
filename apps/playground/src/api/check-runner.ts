import { type ChildProcess, fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { CheckResult, PlaygroundFiles } from "../checker/checker";

export type CheckReply = { readonly result: CheckResult } | { readonly failure: string };

const TIME_LIMIT_SECONDS = 5;
const POOL_SIZE = 3;
const folder = fileURLToPath(new URL(".", import.meta.url));

/**
 * Keeps a few checker processes warm and gives each request its own. A process runs a single check
 * and is then killed, so a stranger's SQL never shares a process with the next request, and a check
 * that crashes or runs out of memory takes nothing else down with it. A process can't write files
 * or start programs, and it is stopped when a check takes too long.
 */
export class CheckRunner {
  private readonly ready: ChildProcess[] = [];
  private readonly waiters: ((child: ChildProcess) => void)[] = [];
  private alive = 0;

  constructor() {
    this.refill();
  }

  async run(files: PlaygroundFiles): Promise<CheckReply> {
    const child = await this.take();

    try {
      return await this.check(child, files);
    } finally {
      child.kill("SIGKILL");
    }
  }

  private take(): Promise<ChildProcess> {
    const ready = this.ready.shift();
    return ready ? Promise.resolve(ready) : new Promise((resolve) => this.waiters.push(resolve));
  }

  private refill(): void {
    while (this.alive < POOL_SIZE) {
      this.alive++;
      this.spawn();
    }
  }

  private spawn(): void {
    const child = fork(`${folder}check-process.mjs`, {
      env: {},
      execArgv: ["--permission", `--allow-fs-read=${folder}*`],
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });

    child.once("exit", () => this.forget(child));
    child.once("message", () => this.hand(child));
  }

  private hand(child: ChildProcess): void {
    const waiter = this.waiters.shift();
    if (waiter) waiter(child);
    else this.ready.push(child);
  }

  private forget(child: ChildProcess): void {
    this.alive--;
    const index = this.ready.indexOf(child);
    if (index >= 0) this.ready.splice(index, 1);
    this.refill();
  }

  private check(child: ChildProcess, files: PlaygroundFiles): Promise<CheckReply> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => child.kill("SIGKILL"), TIME_LIMIT_SECONDS * 1000);

      const finish = (reply: CheckReply) => {
        clearTimeout(timer);
        child.off("message", onMessage);
        child.off("exit", onExit);
        resolve(reply);
      };

      const onMessage = (reply: unknown) => finish(reply as CheckReply);

      const onExit = () =>
        finish(
          child.signalCode === "SIGKILL"
            ? {
                failure: `The check took more than ${TIME_LIMIT_SECONDS} seconds, so it was stopped.`,
              }
            : { failure: "The check stopped before it was done." },
        );

      child.once("message", onMessage);
      child.once("exit", onExit);
      child.send(files);
    });
  }
}
