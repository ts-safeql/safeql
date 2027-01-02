import { type CheckResult, PlaygroundChecker, type PlaygroundFiles } from "./checker/checker";
import { listLibraryNames } from "./checker/libraries";

export type CheckReply = Readonly<
  | { files: PlaygroundFiles; result: CheckResult; time: number }
  | { files: PlaygroundFiles; failure: string }
>;

const checker = new PlaygroundChecker();
let latest: PlaygroundFiles | undefined;
let isChecking = false;
let startedFor: string | undefined;

self.onmessage = ({ data }: MessageEvent<PlaygroundFiles>) => {
  latest = data;

  if (!isChecking) {
    void checkLatest();
  }
};

async function checkLatest(): Promise<void> {
  isChecking = true;

  while (latest) {
    const files: PlaygroundFiles = latest;
    latest = undefined;
    self.postMessage(await checkFiles(files));
  }

  isChecking = false;
}

async function checkFiles(files: PlaygroundFiles): Promise<CheckReply> {
  try {
    await startUp(files);
    const started = performance.now();
    const result = await checker.check(files);
    return { files, result, time: performance.now() - started };
  } catch (error) {
    return { files, failure: error instanceof Error ? error.message : String(error) };
  }
}

/** Starts the database and loads the libraries, which would make the first check look slow. */
async function startUp({ schema, code }: PlaygroundFiles): Promise<void> {
  const setup = JSON.stringify([schema, listLibraryNames(code)]);

  if (setup !== startedFor) {
    await checker.check({ schema, code });
    startedFor = setup;
  }
}
