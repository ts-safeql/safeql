// @vitest-environment happy-dom
import { URL } from "node:url";
import { closeLintPanel, openLintPanel } from "@codemirror/lint";
import { EditorView } from "codemirror";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import html from "../index.html?raw";
import { PlaygroundChecker, type PlaygroundFiles } from "../src/checker/checker";
import { examples } from "../src/examples";

const schema = "CREATE TABLE person (id int NOT NULL, name text NOT NULL);";

class InProcessWorker extends EventTarget {
  private readonly checker = new PlaygroundChecker();

  async postMessage(files: PlaygroundFiles): Promise<void> {
    const data = { result: await this.checker.check(files), time: 1 };
    this.dispatchEvent(new MessageEvent("message", { data }));
  }
}

class PageTestDriver {
  static async open(): Promise<PageTestDriver> {
    document.body.innerHTML = html.split(/<\/?body>/)[1];
    await import("../src/main");
    return new PageTestDriver();
  }

  get files(): PlaygroundFiles {
    return { schema: this.read("schema"), code: this.read("code") };
  }

  get state(): string | undefined {
    return document.querySelector<HTMLElement>("#status")!.dataset.state;
  }

  get problems(): (string | null)[] {
    return [...document.querySelectorAll("#problems pre")].map((item) => item.textContent);
  }

  get marks(): (string | null)[] {
    return [...document.querySelectorAll(".cm-lintRange")].map((mark) => mark.textContent);
  }

  get buttons(): (string | null)[] {
    return [...document.querySelectorAll("button")].map((button) => button.textContent);
  }

  get selectedLine(): number {
    const { doc, selection } = this.findEditor("code").state;
    return doc.lineAt(selection.main.head).number;
  }

  async check(files: PlaygroundFiles): Promise<void> {
    this.findEditor("code").contentDOM.blur();
    this.write("schema", files.schema);
    this.write("code", files.code);
    await this.waitForCheck();
  }

  write(id: "schema" | "code", text: string): void {
    const view = this.findEditor(id);
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
  }

  insertInSchema(at: number, text: string): void {
    this.findEditor("schema").dispatch({ changes: { from: at, insert: text } });
  }

  chooseExample(name: string): void {
    const list = document.querySelector<HTMLSelectElement>("#examples")!;
    list.selectedIndex = [...list.options].findIndex(({ text }) => text === name);
    list.dispatchEvent(new Event("change"));
  }

  click(name: string, index = 0): void {
    const buttons = [...document.querySelectorAll("button")];
    buttons.filter(({ textContent }) => textContent === name)[index].click();
  }

  applyFixInEditor(): void {
    const view = this.findEditor("code");
    openLintPanel(view);
    view.dom.querySelector<HTMLElement>(".cm-diagnosticAction")!.click();
    closeLintPanel(view);
  }

  async waitForCheck(): Promise<void> {
    const status = document.querySelector("#status")!;
    await vi.waitFor(() => expect(status.textContent).not.toBe("Checking…"), { timeout: 20_000 });
  }

  private read(id: "schema" | "code"): string {
    return this.findEditor(id).state.doc.toString();
  }

  private findEditor(id: "schema" | "code"): EditorView {
    return EditorView.findFromDOM(document.querySelector<HTMLElement>(`#${id} .cm-editor`)!)!;
  }
}

describe("page", () => {
  let page: PageTestDriver;

  beforeAll(async () => {
    vi.stubGlobal("Worker", InProcessWorker);
    vi.stubGlobal("URL", URL);
    page = await PageTestDriver.open();
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it("should open the example that you choose", async () => {
    // ARRANGE
    await page.check({ schema: "", code: "" });
    const { name, schema, code } = examples[2];

    // ACT
    page.chooseExample(name);

    // ASSERT
    expect(page.files).toEqual({ schema, code });
  });

  it.each([
    ["no problem", "clean", schema, "sql<{ id: number }>`SELECT id FROM person`;"],
    ["a problem in a query", "problems", schema, "sql`SELECT nope FROM person`;"],
    ["a mistake in the schema", "problems", "CREATE TABEL person (id int);", ""],
  ])("should show in the status that there is %s", async (_, state, schema, code) => {
    // ACT
    await page.check({ schema, code });

    // ASSERT
    expect(page.state).toBe(state);
  });

  it("should mark a problem in the code", async () => {
    // ACT
    await page.check({ schema, code: "sql`SELECT id FROM person WHERE nope`;" });

    // ASSERT
    expect(page.marks.join("")).toBe("nope");
  });

  it("should mark a warning as a warning", async () => {
    // ARRANGE
    const warn = '/* eslint @ts-safeql/check-sql: "warn" */';

    // ACT
    await page.check({ schema, code: `${warn} sql\`SELECT nope FROM person\`;` });

    // ASSERT
    expect(document.querySelectorAll(".cm-lintRange-warning")).not.toHaveLength(0);
  });

  it("should show the line that the editor shows, also after a line separator", async () => {
    // ACT
    await page.check({ schema, code: "// a\u2028b\nsql`SELECT nope FROM person`;" });

    // ASSERT
    expect(page.buttons).toEqual(["Line 2"]);
  });

  it("should mark the place where the schema is wrong", async () => {
    // ACT
    await page.check({ schema: "\nCREATE TABEL person (id int);", code: "" });

    // ASSERT
    expect(page.marks).toEqual(["T"]);
    expect(page.buttons).toEqual(["Line 2"]);
  });

  it("should remove the mark once the schema is fixed", async () => {
    // ARRANGE
    await page.check({ schema: "CREAT TABLE person (id int);", code: "" });

    // ACT
    page.insertInSchema("CREAT".length, "E");
    await page.waitForCheck();

    // ASSERT
    expect(page.marks).toEqual([]);
  });

  it("should show a schema error that has no place", async () => {
    // ACT
    await page.check({ schema: "SELECT 1 / 0;", code: "" });

    // ASSERT
    expect(page.problems).toEqual(["division by zero"]);
    expect(page.buttons).toEqual([]);
  });

  it("should write the type into the code when you apply a fix", async () => {
    // ARRANGE
    await page.check({ schema, code: "sql`SELECT id FROM person`;" });

    // ACT
    page.click("Apply fix");
    await page.waitForCheck();

    // ASSERT
    expect(page.files.code).toBe("sql<{ id: number }>`SELECT id FROM person`;");
    expect(page.problems).toEqual([]);
  });

  it("should apply a fix from the problem in the editor", async () => {
    // ARRANGE
    await page.check({ schema, code: "sql`SELECT id FROM person`;" });

    // ACT
    page.applyFixInEditor();

    // ASSERT
    expect(page.files.code).toBe("sql<{ id: number }>`SELECT id FROM person`;");
  });

  it("should not apply a fix to code that has changed since the check", async () => {
    // ARRANGE
    const code = "sql`SELECT id FROM person`;\nsql`SELECT name FROM person`;";
    await page.check({ schema, code });

    // ACT
    page.click("Apply fix", 0);
    page.click("Apply fix", 1);

    // ASSERT
    expect(page.files.code).toBe(
      "sql<{ id: number }>`SELECT id FROM person`;\nsql`SELECT name FROM person`;",
    );
  });

  it("should go to the line of a problem", async () => {
    // ARRANGE
    await page.check({ schema, code: "\n\nsql`SELECT nope FROM person`;" });

    // ACT
    page.click("Line 3");

    // ASSERT
    expect(page.selectedLine).toBe(3);
  });

  it("should go to the line of a type", async () => {
    // ARRANGE
    await page.check({ schema, code: "\nsql<{ id: number }>`SELECT id FROM person`;" });

    // ACT
    page.click("Line 2");

    // ASSERT
    expect(page.selectedLine).toBe(2);
  });

  it("should go to the last line when the line of a problem is gone", async () => {
    // ARRANGE
    await page.check({ schema, code: "\n\nsql`SELECT nope FROM person`;" });
    page.write("code", "\n");

    // ACT
    page.click("Line 3");

    // ASSERT
    expect(page.selectedLine).toBe(2);
  });
});
