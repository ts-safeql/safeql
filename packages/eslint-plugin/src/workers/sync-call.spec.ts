import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSyncCall } from "./sync-call";

let rootDir: string;

beforeAll(() => {
  rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "safeql-sync-call-"));
});

afterAll(() => fs.rmSync(rootDir, { recursive: true, force: true }));

describe("createSyncCall", () => {
  it("should answer a call after an earlier one ran out of time", () => {
    // ARRANGE
    const timeout = 3000;

    const wait = createSyncCall<{ run: (ms: number) => Promise<number> }>(
      writeWorker("(ms) => new Promise((resolve) => setTimeout(() => resolve(ms), ms))"),
      timeout,
    );

    wait("run", 0);

    // ACT
    const late = getFailure(() => wait("run", 3200));
    const answer = wait("run", 400);

    // ASSERT
    expect(late).toMatchObject({ message: "The SafeQL worker did not answer within 3 seconds" });
    expect(answer).toBe(400);
  });

  it("should throw the error that keeps the worker from starting", () => {
    // ARRANGE
    const file = path.join(rootDir, "broken.mjs");
    fs.writeFileSync(file, `import "./missing.mjs";`);
    const call = createSyncCall<{ run: () => Promise<void> }>(file, 5000);

    // ACT
    const failure = getFailure(() => call("run"));

    // ASSERT
    expect(failure).toMatchObject({ message: expect.stringContaining("missing.mjs") });
  });

  it("should throw the error that stops the worker and answer the next call", () => {
    // ARRANGE
    const call = createSyncCall<{ run: (crash: boolean) => Promise<string> }>(
      writeWorker(`(crash) => crash
        ? new Promise(() => setTimeout(() => { throw new Error("socket lost"); }))
        : Promise.resolve("checked")`),
      5000,
    );

    // ACT
    const failure = getFailure(() => call("run", true));
    const answer = call("run", false);

    // ASSERT
    expect(failure).toMatchObject({ message: "socket lost" });
    expect(answer).toBe("checked");
  });
});

function writeWorker(handler: string): string {
  const file = path.join(rootDir, `worker-${fs.readdirSync(rootDir).length}.mjs`);
  const source = pathToFileURL(path.join(import.meta.dirname, "sync-call.ts")).href;

  fs.writeFileSync(
    file,
    `import { handleSyncCalls } from "${source}";\nhandleSyncCalls({ run: ${handler} });`,
  );

  return file;
}

function getFailure(run: () => unknown): unknown {
  try {
    return run();
  } catch (error) {
    return error;
  }
}
