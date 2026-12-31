import type { PlaygroundFiles } from "./checker/checker";
import type { CheckReply } from "./checker.worker";

export type CheckState = "checking" | "stopped" | CheckReply;

const TYPING_PAUSE_MS = 150;

/** Checks the files while they change, one check at a time, and shows only the latest result. */
export class LiveChecker {
  private waiting: PlaygroundFiles | undefined;
  private typing: ReturnType<typeof setTimeout> | undefined;
  private isBusy = false;
  private hasStopped = false;

  constructor(
    private readonly worker: Pick<Worker, "addEventListener" | "postMessage">,
    private readonly show: (state: CheckState) => void,
  ) {
    worker.addEventListener("message", ({ data }: MessageEvent<CheckReply>) => this.receive(data));
    worker.addEventListener("error", () => this.stop());
  }

  check(files: PlaygroundFiles): void {
    if (this.hasStopped) {
      return;
    }

    this.waiting = files;
    this.show("checking");
    clearTimeout(this.typing);
    this.typing = setTimeout(() => {
      this.typing = undefined;
      this.sendWaiting();
    }, TYPING_PAUSE_MS);
  }

  private sendWaiting(): void {
    if (this.waiting && !this.typing && !this.isBusy) {
      this.isBusy = true;
      this.worker.postMessage(this.waiting);
      this.waiting = undefined;
    }
  }

  private receive(reply: CheckReply): void {
    this.isBusy = false;

    if (this.waiting) {
      this.sendWaiting();
    } else {
      this.show(reply);
    }
  }

  private stop(): void {
    this.hasStopped = true;
    clearTimeout(this.typing);
    this.show("stopped");
  }
}
