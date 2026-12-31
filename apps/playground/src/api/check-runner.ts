import type { ChildProcess } from "node:child_process";
import path from "node:path";
import type { CheckResult, PlaygroundFiles } from "../checker/checker";
import { startLockedProcess } from "./locked-process";

export type CheckReply = { readonly result: CheckResult } | { readonly failure: string };

type TakeProcess = (child: ChildProcess | undefined) => void;

const CHECK_PROCESS = path.join(import.meta.dirname, "check-process.mjs");
const PROCESSES = 3;
const MAX_WAITING = 20;
const MAX_WAIT_SECONDS = 10;
const RESTART_SECONDS = 1;

export interface CheckRunnerOptions {
  readonly maxCheckSeconds?: number;
}

/**
 * Checks files from strangers, each in a locked process that is used once. A few processes are kept
 * ready, so a check doesn't wait for one to start. Together they can use up to 4.5 GB of memory.
 */
export class CheckRunner {
  private readonly processes = new Set<ChildProcess>();
  private readonly waiting: TakeProcess[] = [];
  private ready: ChildProcess[] = [];
  private readonly maxCheckSeconds: number;
  private isClosed = false;

  constructor({ maxCheckSeconds = 5 }: CheckRunnerOptions = {}) {
    this.maxCheckSeconds = maxCheckSeconds;
    this.startProcesses();
  }

  async run(files: PlaygroundFiles): Promise<CheckReply> {
    const child = await this.takeProcess();

    if (!child) {
      return { failure: "The playground is busy right now. Try again in a moment." };
    }

    try {
      return await sendFiles(child, files, this.maxCheckSeconds);
    } finally {
      child.kill("SIGKILL");
    }
  }

  close(): void {
    this.isClosed = true;
    this.ready = [];
    this.processes.forEach((child) => child.kill("SIGKILL"));
    this.waiting.splice(0).forEach((take) => take(undefined));
  }

  private async takeProcess(): Promise<ChildProcess | undefined> {
    const child = this.ready.shift();

    if (child || this.isClosed || this.waiting.length >= MAX_WAITING) {
      return child;
    }

    return new Promise((take) => {
      this.waiting.push(take);

      setTimeout(() => {
        const place = this.waiting.indexOf(take);

        if (place !== -1) {
          this.waiting.splice(place, 1);
          take(undefined);
        }
      }, MAX_WAIT_SECONDS * 1000).unref();
    });
  }

  private startProcesses(): void {
    while (!this.isClosed && this.processes.size < PROCESSES) {
      this.startProcess();
    }
  }

  private startProcess(): void {
    const child = startLockedProcess(CHECK_PROCESS);
    let restartSeconds = RESTART_SECONDS;

    const replace = () => {
      if (this.processes.delete(child)) {
        child.kill("SIGKILL");
        this.ready = this.ready.filter((each) => each !== child);
        setTimeout(() => this.startProcesses(), restartSeconds * 1000);
      }
    };

    this.processes.add(child);
    child.on("exit", replace);
    child.on("error", replace);

    child.once("message", () => {
      restartSeconds = 0;
      const take = this.waiting.shift() ?? ((ready) => ready && this.ready.push(ready));
      take(child);
    });
  }
}

async function sendFiles(
  child: ChildProcess,
  files: PlaygroundFiles,
  maxSeconds: number,
): Promise<CheckReply> {
  const { promise, resolve } = Promise.withResolvers<CheckReply>();

  const timer = setTimeout(() => {
    resolve({ failure: `The check took more than ${maxSeconds} seconds, so it was stopped.` });
  }, maxSeconds * 1000);

  child.once("message", (reply) => resolve(reply as CheckReply));
  child.once("exit", () => resolve({ failure: "The check stopped before it was done." }));
  child.send(files);

  const reply = await promise;
  clearTimeout(timer);
  return reply;
}
