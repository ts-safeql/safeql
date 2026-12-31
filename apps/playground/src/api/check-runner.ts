import { type ChildProcess, fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { CheckResult, PlaygroundFiles } from "../checker/checker";

export type CheckReply = { readonly result: CheckResult } | { readonly failure: string };

const TIME_LIMIT_SECONDS = 5;
const WAIT_LIMIT_SECONDS = 10;
const STARTUP_BACKOFF_MS = 1000;
const POOL_SIZE = 3;
const MAX_WAITING = 20;
const BUSY = "The playground is busy right now. Try again in a moment.";
const folder = fileURLToPath(new URL(".", import.meta.url));

type Waiter = (child: ChildProcess | undefined) => void;

/**
 * Keeps a few checker processes warm and gives each request its own. A process runs a single check
 * and is then killed, so a stranger's SQL never shares a process with the next request, and a check
 * that crashes takes nothing else down with it. A process can't write files or start programs, and
 * it is stopped when a check takes too long. The checks share the function's memory, so a run-away
 * one can still exhaust it. Only a few requests wait for a free process, and only for a while, so a
 * burst can't pile up unboundedly.
 */
export class CheckRunner {
  private readonly ready: ChildProcess[] = [];
  private readonly waiters: Waiter[] = [];
  private alive = 0;

  constructor() {
    this.refill();
  }

  async run(files: PlaygroundFiles): Promise<CheckReply> {
    const child = await this.take();

    if (!child) {
      return { failure: BUSY };
    }

    try {
      return await this.check(child, files);
    } finally {
      child.kill("SIGKILL");
    }
  }

  private take(): Promise<ChildProcess | undefined> {
    const ready = this.ready.shift();

    if (ready) {
      return Promise.resolve(ready);
    }

    if (this.waiters.length >= MAX_WAITING) {
      return Promise.resolve(undefined);
    }

    return new Promise((resolve) => {
      const settle: Waiter = (child) => {
        clearTimeout(timer);
        const index = this.waiters.indexOf(settle);
        if (index >= 0) this.waiters.splice(index, 1);
        resolve(child);
      };

      const timer = setTimeout(() => settle(undefined), WAIT_LIMIT_SECONDS * 1000);
      this.waiters.push(settle);
    });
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

    let started = false;
    let gone = false;

    const forget = () => {
      if (gone) return;
      gone = true;
      this.alive--;
      const index = this.ready.indexOf(child);
      if (index >= 0) this.ready.splice(index, 1);
      if (started) this.refill();
      else setTimeout(() => this.refill(), STARTUP_BACKOFF_MS);
    };

    child.once("message", () => {
      started = true;
      this.hand(child);
    });
    child.once("error", forget);
    child.once("exit", forget);
  }

  private hand(child: ChildProcess): void {
    const waiter = this.waiters.shift();
    if (waiter) waiter(child);
    else this.ready.push(child);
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
