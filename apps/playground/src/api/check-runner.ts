import type { ChildProcess } from "node:child_process";
import path from "node:path";
import type { CheckResult, PlaygroundFiles } from "../checker/checker";
import { startLockedProcess } from "./locked-process";

export type CheckReply =
  { readonly result: CheckResult } | { readonly failure: string; readonly isBusy?: boolean };

type TakeProcess = (child: ChildProcess | undefined) => void;

const CHECK_PROCESS = path.join(import.meta.dirname, "check-process.mjs");
const MAX_WAITING = 20;
const RESTART_SECONDS = 1;

export interface CheckRunnerOptions {
  readonly processes?: number;
  readonly maxCheckSeconds?: number;
  readonly maxWaitSeconds?: number;
}

/**
 * Checks files from strangers, each in a locked process that is used once. A few processes are kept
 * ready, so a check doesn't wait for one to start. Three can use up to 4.5 GB of memory together.
 * They start one after another, because that gives the first answer sooner on a small server.
 */
export class CheckRunner {
  private readonly processes = new Set<ChildProcess>();
  private readonly waiting: TakeProcess[] = [];
  private ready: ChildProcess[] = [];
  private readonly options: Required<CheckRunnerOptions>;
  private starting: ChildProcess | undefined;
  private isClosed = false;

  constructor({
    processes = 3,
    maxCheckSeconds = 5,
    maxWaitSeconds = 10,
  }: CheckRunnerOptions = {}) {
    this.options = { processes, maxCheckSeconds, maxWaitSeconds };
    this.startProcess();
  }

  async run(files: PlaygroundFiles): Promise<CheckReply> {
    const child = await this.takeProcess();

    if (!child) {
      return {
        failure: "The playground is busy right now. Try again in a moment.",
        isBusy: true,
      };
    }

    try {
      return await sendFiles(child, files, this.options.maxCheckSeconds);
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
      }, this.options.maxWaitSeconds * 1000).unref();
    });
  }

  private startProcess(): void {
    if (this.isClosed || this.starting || this.processes.size >= this.options.processes) {
      return;
    }

    const child = startLockedProcess(CHECK_PROCESS);
    this.starting = child;
    this.processes.add(child);
    child.on("exit", () => this.replace(child));
    child.on("error", () => this.replace(child));

    child.once("message", () => {
      const take = this.waiting.shift() ?? ((ready) => ready && this.ready.push(ready));
      take(child);
      this.starting = undefined;
      this.startProcess();
    });
  }

  private replace(child: ChildProcess): void {
    if (!this.processes.delete(child)) {
      return;
    }

    const isBroken = this.starting === child;
    this.starting = isBroken ? undefined : this.starting;
    this.ready = this.ready.filter((each) => each !== child);
    child.kill("SIGKILL");
    setTimeout(() => this.startProcess(), isBroken ? RESTART_SECONDS * 1000 : 0);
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
