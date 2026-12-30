import { createAnswer, formatAnswer } from "./api/answer";
import { type CheckResult, PlaygroundChecker, type PlaygroundFiles } from "./checker/checker";
import { listLibraryNames } from "./checker/libraries";

export type CheckReply = Readonly<
  | { files: PlaygroundFiles; result: CheckResult; time: number }
  | { files: PlaygroundFiles; failure: string }
>;

export interface ApiRequest {
  readonly requestId: number;
  readonly files: PlaygroundFiles;
  readonly json: boolean;
  readonly origin: string;
}

export interface ApiReply {
  readonly requestId: number;
  readonly status: number;
  readonly body: string;
}

const checker = new PlaygroundChecker();
let latest: PlaygroundFiles | undefined;
const requests: ApiRequest[] = [];
let isRunning = false;
let startedFor: string | undefined;

self.onmessage = ({ data }: MessageEvent<PlaygroundFiles | ApiRequest>) => {
  if ("requestId" in data) {
    requests.push(data);
  } else {
    latest = data;
  }

  if (!isRunning) {
    void run();
  }
};

async function run(): Promise<void> {
  isRunning = true;

  while (requests.length > 0 || latest) {
    const request = requests.shift();

    if (request) {
      self.postMessage(await answer(request));
    } else if (latest) {
      const files = latest;
      latest = undefined;
      self.postMessage(await checkFiles(files));
    }
  }

  isRunning = false;
}

async function answer(request: ApiRequest): Promise<ApiReply> {
  const { requestId, files, json, origin } = request;

  try {
    const result = await checker.check(files);
    const answer = await createAnswer({ files, result, origin });
    const body = json ? JSON.stringify(answer, null, 2) : formatAnswer(answer);
    return { requestId, status: 200, body };
  } catch (error) {
    return { requestId, status: 500, body: error instanceof Error ? error.message : String(error) };
  }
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
