import { type CheckResult, PlaygroundChecker, type PlaygroundFiles } from "./checker/checker";

export type CheckReply = Readonly<{ result: CheckResult; time: number } | { failure: string }>;

const checker = new PlaygroundChecker();

self.onmessage = async ({ data }: MessageEvent<PlaygroundFiles>) => {
  self.postMessage(await checkFiles(data));
};

async function checkFiles(files: PlaygroundFiles): Promise<CheckReply> {
  const started = performance.now();

  try {
    const result = await checker.check(files);
    return { result, time: performance.now() - started };
  } catch (error) {
    return { failure: error instanceof Error ? error.message : String(error) };
  }
}
