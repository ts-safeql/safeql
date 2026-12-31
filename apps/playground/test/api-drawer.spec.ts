// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import html from "../index.html?raw";
import { createAnswer, formatAnswer } from "../src/api/answer";
import { PlaygroundChecker } from "../src/checker/checker";

const files = {
  schema: "CREATE TABLE person (id int NOT NULL, name text);",
  code: "sql<{ name: string }>`SELECT name FROM person`;",
};

class IdleWorker extends EventTarget {
  postMessage(): void {}
}

class ApiDrawerTestDriver {
  static async open(address: string, mode = "vercel"): Promise<ApiDrawerTestDriver> {
    vi.resetModules();
    vi.stubEnv("MODE", mode);
    vi.stubGlobal("Worker", IdleWorker);
    history.replaceState(null, "", address);
    document.body.innerHTML = html.split(/<\/?body>/)[1];
    await import("../src/main");
    return new ApiDrawerTestDriver();
  }

  private readonly button = document.querySelector<HTMLButtonElement>("#api")!;
  private readonly drawer = document.querySelector<HTMLDialogElement>("#api-drawer")!;

  get hasButton(): boolean {
    return !this.button.hidden;
  }

  get isOpen(): boolean {
    return this.drawer.open;
  }

  get address(): string {
    return location.pathname + location.search + location.hash;
  }

  get request(): string | null {
    return this.drawer.querySelector("#api-request")!.textContent;
  }

  get response(): string | null {
    return this.drawer.querySelector("#api-response")!.textContent;
  }

  open(): void {
    this.button.click();
  }

  close(): void {
    this.drawer.querySelector("button")!.click();
  }

  choose(format: "text" | "json"): void {
    this.drawer.querySelector<HTMLInputElement>(`input[value="${format}"]`)!.click();
  }

  listTokens(kind: string): (string | null)[] {
    return [...this.drawer.querySelectorAll(`.${kind}`)].map((token) => token.textContent);
  }
}

describe("API drawer", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("should open from the button and stay open after a reload", async () => {
    // ARRANGE
    const page = await ApiDrawerTestDriver.open("/#files");
    const before = page.isOpen;

    // ACT
    page.open();
    const { isOpen, address } = page;
    const reloaded = await ApiDrawerTestDriver.open(address);

    // ASSERT
    expect([before, isOpen, address]).toEqual([false, true, "/?api#files"]);
    expect(reloaded.isOpen).toBe(true);
  });

  it("should give the address of the page back when it closes", async () => {
    // ARRANGE
    const page = await ApiDrawerTestDriver.open("/?api#files");

    // ACT
    page.close();

    // ASSERT
    expect([page.isOpen, page.address]).toEqual([false, "/#files"]);
  });

  it("should show a request and the answer that the endpoint gives to it", async () => {
    // ARRANGE
    const answer = createAnswer(files, await new PlaygroundChecker().check(files), location.origin);

    // ACT
    const page = await ApiDrawerTestDriver.open("/?api");

    // ASSERT
    const link = `${location.origin}/#…`;
    expect(page.request).toBe(
      [
        `curl ${location.origin}/check \\`,
        "  --data-urlencode schema@schema.sql \\",
        "  --data-urlencode code@query.ts",
      ].join("\n"),
    );
    expect(page.response).toBe(formatAnswer({ ...answer, link }));
  });

  it("should show the request and the answer in JSON", async () => {
    // ARRANGE
    const answer = createAnswer(files, await new PlaygroundChecker().check(files), location.origin);
    const page = await ApiDrawerTestDriver.open("/?api");

    // ACT
    page.choose("json");

    // ASSERT
    const link = `${location.origin}/#…`;
    expect(page.request).toContain("--header 'Accept: application/json'");
    expect(JSON.parse(page.response!)).toEqual({ ...answer, link });
  });

  it("should go back to text", async () => {
    // ARRANGE
    const page = await ApiDrawerTestDriver.open("/?api");
    const { request, response } = page;
    page.choose("json");

    // ACT
    page.choose("text");

    // ASSERT
    expect([page.request, page.response]).toEqual([request, response]);
  });

  it("should color the parts of the request and of the JSON", async () => {
    // ARRANGE
    const page = await ApiDrawerTestDriver.open("/?api");

    // ACT
    page.choose("json");

    // ASSERT
    expect(page.listTokens("url")).toEqual([`${location.origin}/check`]);
    expect(page.listTokens("flag")).toEqual(["--header", "--data-urlencode", "--data-urlencode"]);
    expect(page.listTokens("key")).toContain('"isFixed"');
    expect(page.listTokens("string")).toEqual(
      expect.arrayContaining(["'Accept: application/json'", '"code"']),
    );
    expect(page.listTokens("number")).toEqual(["1", "1"]);
    expect(page.listTokens("keyword")).toEqual(["curl", "true"]);
  });

  it("should not offer the API in a build without the endpoint", async () => {
    // ACT
    const page = await ApiDrawerTestDriver.open("/?api", "production");

    // ASSERT
    expect([page.hasButton, page.isOpen]).toEqual([false, false]);
  });
});
