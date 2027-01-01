import { javascript } from "@codemirror/lang-javascript";
import { PostgreSQL, sql } from "@codemirror/lang-sql";
import type { CheckResult, PlaygroundFiles } from "./checker/checker";
import type { CheckReply } from "./checker.worker";
import { CodeEditor } from "./editor";
import { examples } from "./examples";

type CheckedResult = Extract<CheckResult, { kind: "checked" }>;
type SchemaError = Extract<CheckResult, { kind: "schema-error" }>;
type Problem = CheckedResult["messages"][number];
type Status = "checking" | "problems" | "clean";

const TYPING_PAUSE_MS = 150;

const worker = new Worker(new URL("./checker.worker.ts", import.meta.url), { type: "module" });
const status = findElement("#status");
const results = findElement("#results");
let typing: ReturnType<typeof setTimeout> | undefined;

const schemaEditor = new CodeEditor({
  parent: findElement("#schema"),
  label: "Schema",
  language: sql({ dialect: PostgreSQL }),
  onChange: checkSoon,
});

const codeEditor = new CodeEditor({
  parent: findElement("#code"),
  label: "Queries",
  language: javascript({ typescript: true }),
  onChange: checkSoon,
});

worker.addEventListener("message", ({ data }: MessageEvent<CheckReply>) => {
  const { schema, code } = readFiles();

  if (data.files.schema === schema && data.files.code === code) {
    showReply(data);
  }
});

worker.addEventListener("error", ({ message }) => {
  showFailure(`The checker stopped: ${message}. Reload the page to start it again.`);
});

schemaEditor.write(examples[0].schema);
codeEditor.write(examples[0].code);

function readFiles(): PlaygroundFiles {
  return { schema: schemaEditor.read(), code: codeEditor.read() };
}

function checkSoon(): void {
  showStatus("checking", "Checking…");
  clearTimeout(typing);
  typing = setTimeout(() => worker.postMessage(readFiles()), TYPING_PAUSE_MS);
}

function showReply(reply: CheckReply): void {
  if ("failure" in reply) {
    showFailure(reply.failure);
  } else if (reply.result.kind === "schema-error") {
    showSchemaError(reply.result);
  } else {
    showChecked(reply.result, reply.time);
  }
}

function showChecked({ messages, types }: CheckedResult, time: number): void {
  schemaEditor.showDiagnostics([]);
  codeEditor.showDiagnostics(messages.map(toDiagnostic));

  const items = [
    ...messages.map(({ line, message }) => ({ line, item: createItem(codeEditor, line, message) })),
    ...types
      .filter(({ isAccepted }) => isAccepted)
      .map(({ line, type }) => ({ line, item: createAccepted(line, type) })),
  ];

  showResults(items.toSorted((a, b) => a.line - b.line).map(({ item }) => item));

  const count = messages.length === 1 ? "1 problem" : `${messages.length} problems`;
  showStatus(messages.length > 0 ? "problems" : "clean", `${count}, ${Math.round(time)} ms`);
}

function showSchemaError({ message, position }: SchemaError): void {
  codeEditor.showDiagnostics([]);

  if (position === null) {
    schemaEditor.showDiagnostics([]);
    showResults([createMessage(message)]);
  } else {
    const line = schemaEditor.read().slice(0, position).split("\n").length;
    const to = schemaEditor.findWordEnd(position);
    schemaEditor.showDiagnostics([{ from: position, to, severity: "error", message }]);
    showResults([createItem(schemaEditor, line, message)]);
  }

  showStatus("problems", "The schema has an error");
}

function showFailure(message: string): void {
  schemaEditor.showDiagnostics([]);
  codeEditor.showDiagnostics([]);
  showResults([createMessage(message)]);
  showStatus("problems", "SafeQL failed");
}

function toDiagnostic({ line, column, endLine = line, endColumn = column, message }: Problem) {
  return {
    from: codeEditor.toOffset(line, column),
    to: codeEditor.toOffset(endLine, endColumn),
    severity: "error" as const,
    message,
  };
}

function createAccepted(line: number, type: string): HTMLLIElement {
  const item = createItem(codeEditor, line, type);
  item.toggleAttribute("data-accepted", true);
  return item;
}

function createItem(editor: CodeEditor, line: number, text: string): HTMLLIElement {
  const place = document.createElement("button");
  place.type = "button";
  place.className = "line";
  place.textContent = `Line ${line}`;
  place.addEventListener("click", () => editor.goToLine(line));

  const item = createMessage(text);
  item.prepend(place);
  return item;
}

function createMessage(text: string): HTMLLIElement {
  const item = document.createElement("li");
  const content = document.createElement("pre");
  content.textContent = text;
  item.append(content);
  return item;
}

function showResults(items: readonly HTMLLIElement[]): void {
  const empty = document.createElement("li");
  empty.className = "empty";
  empty.textContent = "No problems found.";
  results.replaceChildren(...(items.length > 0 ? items : [empty]));
}

function showStatus(state: Status, text: string): void {
  status.dataset.state = state;
  status.textContent = text;
}

function findElement(selector: string): HTMLElement {
  return document.querySelector<HTMLElement>(selector)!;
}
