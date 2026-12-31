import { javascript } from "@codemirror/lang-javascript";
import { PostgreSQL, sql } from "@codemirror/lang-sql";
import type { CheckReply } from "./checker.worker";
import { CodeEditor } from "./editor";
import { examples } from "./examples";
import { type CheckState, LiveChecker } from "./live-checker";

const worker = new Worker(new URL("./checker.worker.ts", import.meta.url), { type: "module" });
const [firstExample] = examples;
const liveChecker = new LiveChecker(worker, showState);

const schemaEditor = new CodeEditor({
  parent: findElement("#schema"),
  label: "Schema",
  language: sql({ dialect: PostgreSQL }),
  onChange: checkFiles,
});

const codeEditor = new CodeEditor({
  parent: findElement("#code"),
  label: "Queries",
  language: javascript({ typescript: true }),
  onChange: checkFiles,
});

schemaEditor.write(firstExample.schema);
codeEditor.write(firstExample.code);

function checkFiles(): void {
  liveChecker.check({ schema: schemaEditor.read(), code: codeEditor.read() });
}

function showState(state: CheckState): void {
  if (state === "checking") {
    showStatus("Checking…");
  } else if (state === "stopped") {
    showStatus("The checker stopped. Reload the page to start it again.");
  } else {
    showReply(state);
  }
}

function showReply(reply: CheckReply): void {
  if ("failure" in reply) {
    showResult(`SafeQL failed: ${reply.failure}`, [], []);
    return;
  }

  const { result, time } = reply;

  if (result.kind === "schema-error") {
    showResult(`The schema has an error: ${result.message}`, [], []);
    return;
  }

  const { messages, types } = result;
  const count = messages.length === 1 ? "1 problem" : `${messages.length} problems`;

  showResult(
    `${count}, ${Math.round(time)} ms`,
    types.map(({ line, type }) => `Line ${line}: ${type}`),
    messages.map(({ line, message }) => `Line ${line}: ${message}`),
  );
}

function showResult(status: string, types: readonly string[], problems: readonly string[]): void {
  showStatus(status);
  showList("#types", types);
  showList("#problems", problems);
}

function showList(selector: string, texts: readonly string[]): void {
  const items = texts.map((text) => {
    const item = document.createElement("li");
    item.textContent = text;
    return item;
  });

  findElement(selector).replaceChildren(...items);
}

function showStatus(text: string): void {
  findElement("#status").textContent = text;
}

function findElement(selector: string): HTMLElement {
  return document.querySelector<HTMLElement>(selector)!;
}
