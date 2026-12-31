import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlaygroundFiles } from "../src/checker/checker";
import type { CheckReply } from "../src/checker.worker";
import { type CheckState, LiveChecker } from "../src/live-checker";

const [first, second, third] = ["first", "second", "third"].map((code) => ({ schema: "", code }));

class LiveCheckerTestDriver {
  readonly sent: PlaygroundFiles[] = [];
  readonly shown: CheckState[] = [];
  private readonly events = new EventTarget();

  private readonly checker = new LiveChecker(
    {
      addEventListener: this.events.addEventListener.bind(this.events),
      postMessage: (files: PlaygroundFiles) => this.sent.push(files),
    },
    (state) => this.shown.push(state),
  );

  type(files: PlaygroundFiles): void {
    this.checker.check(files);
  }

  typeAndPause(files: PlaygroundFiles): void {
    this.type(files);
    vi.runAllTimers();
  }

  reply(files: PlaygroundFiles): void {
    this.events.dispatchEvent(new MessageEvent("message", { data: replyTo(files) }));
  }

  failToLoad(): void {
    this.events.dispatchEvent(new Event("error"));
  }
}

describe("LiveChecker", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("should send nothing while the typing goes on", () => {
    // ARRANGE
    const driver = new LiveCheckerTestDriver();

    // ACT
    driver.type(first);
    vi.advanceTimersByTime(100);
    driver.type(second);
    vi.advanceTimersByTime(100);

    // ASSERT
    expect(driver.sent).toEqual([]);
  });

  it("should wait for the end of the typing when a check finishes before it", () => {
    // ARRANGE
    const driver = new LiveCheckerTestDriver();
    driver.typeAndPause(first);
    driver.type(second);

    // ACT
    driver.reply(first);
    const sentWhileTyping = [...driver.sent];
    vi.runAllTimers();

    // ASSERT
    expect(sentWhileTyping).toEqual([first]);
    expect(driver.sent).toEqual([first, second]);
  });

  it("should skip to the latest text when more arrives during a check", () => {
    // ARRANGE
    const driver = new LiveCheckerTestDriver();

    // ACT
    driver.typeAndPause(first);
    driver.typeAndPause(second);
    driver.typeAndPause(third);
    driver.reply(first);
    driver.reply(third);

    // ASSERT
    expect(driver.sent).toEqual([first, third]);
    expect(driver.shown.at(-1)).toEqual(replyTo(third));
  });

  it("should ignore a reply for text that has changed since", () => {
    // ARRANGE
    const driver = new LiveCheckerTestDriver();
    driver.typeAndPause(first);
    driver.type(second);

    // ACT
    driver.reply(first);

    // ASSERT
    expect(driver.shown).toEqual(["checking", "checking"]);
  });

  it("should stay stopped when the text changes after the worker fails to load", () => {
    // ARRANGE
    const driver = new LiveCheckerTestDriver();
    driver.type(first);
    driver.failToLoad();

    // ACT
    driver.typeAndPause(second);

    // ASSERT
    expect(driver.shown).toEqual(["checking", "stopped"]);
    expect(driver.sent).toEqual([]);
  });
});

function replyTo({ code }: PlaygroundFiles): CheckReply {
  return { failure: `reply to ${code}` };
}
