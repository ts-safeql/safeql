import { javascript } from "@codemirror/lang-javascript";
import { PostgreSQL, sql } from "@codemirror/lang-sql";
import type { CheckResult, PlaygroundFiles } from "./checker/checker";
import type { CheckReply } from "./checker.worker";
import { CodeEditor } from "./editor";
import { examples } from "./examples";
import { createShareLink, readShareLink } from "./share-link";

type Problems = Extract<CheckResult, { kind: "checked" }>["messages"];
type Problem = Problems[number];
type Status = "checking" | "problems" | "clean";

const TYPING_PAUSE_MS = 150;

const worker = new Worker(new URL("./checker.worker.ts", import.meta.url), { type: "module" });
const status = findElement("#status");
const exampleList = findElement<HTMLSelectElement>("#examples");
const share = findElement<HTMLButtonElement>("#share");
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

exampleList.append(...examples.map(({ name }, index) => new Option(name, String(index))));

exampleList.addEventListener("change", () => {
  openFiles(examples[Number(exampleList.value)]);
});

share.addEventListener("click", async () => {
  const link = await createShareLink(readFiles());
  history.replaceState(null, "", link);
  await navigator.clipboard.writeText(link);
  share.textContent = "Copied";
  setTimeout(() => (share.textContent = "Copy link"), 1500);
});

window.addEventListener("hashchange", openSharedFiles);

worker.addEventListener("message", ({ data }: MessageEvent<CheckReply>) => {
  const { schema, code } = readFiles();

  if (data.files.schema === schema && data.files.code === code) {
    showReply(data);
  }
});

worker.addEventListener("error", ({ message }) => {
  showStatus("problems", `The checker stopped: ${message}. Reload the page to start it again.`);
});

openFiles(examples[0]);
void openSharedFiles();

async function openSharedFiles(): Promise<void> {
  const files = await readShareLink(location.href);

  if (files) {
    openFiles(files);
    exampleList.selectedIndex = -1;
  }
}

function openFiles({ schema, code }: PlaygroundFiles): void {
  schemaEditor.write(schema);
  codeEditor.write(code);
}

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
    showStatus("problems", `SafeQL failed: ${reply.failure}`);
    return;
  }

  const { result, time } = reply;

  if (result.kind === "schema-error") {
    showSchemaError(result);
    return;
  }

  const { messages, types } = result;
  schemaEditor.showDiagnostics([]);
  codeEditor.showDiagnostics(messages.map(toDiagnostic));
  showList("#problems", messages.map(createProblem), "No problems found.");

  showList(
    "#types",
    types.map(({ line, type }) => createItem(codeEditor, line, type)),
    "No query returns rows.",
  );

  const count = messages.length === 1 ? "1 problem" : `${messages.length} problems`;
  showStatus(messages.length > 0 ? "problems" : "clean", `${count}, ${Math.round(time)} ms`);
}

function showSchemaError(error: Extract<CheckResult, { kind: "schema-error" }>): void {
  const at = error.position ?? 0;
  const severity = "error" as const;
  const line = schemaEditor.read().slice(0, at).split("\n").length;

  schemaEditor.showDiagnostics([{ from: at, to: at + 1, severity, message: error.message }]);
  codeEditor.showDiagnostics([]);
  showList("#problems", [createItem(schemaEditor, line, error.message)], "");
  showList("#types", [], "Fix the schema to see the types.");
  showStatus("problems", "The schema has an error");
}

function toDiagnostic(problem: Problem) {
  const { line, column, endLine = line, endColumn = column, message, fix } = problem;

  return {
    from: codeEditor.toOffset(line, column),
    to: codeEditor.toOffset(endLine, endColumn),
    severity: "error" as const,
    message,
    actions: fix ? [{ name: "Apply fix", apply: () => applyFix(problem) }] : [],
  };
}

function applyFix({ fix }: Problem): void {
  if (fix) {
    codeEditor.replace(...fix.range, fix.text);
  }
}

function createProblem(problem: Problem): HTMLLIElement {
  const item = createItem(codeEditor, problem.line, problem.message);

  if (problem.fix) {
    item.append(createButton("Apply fix", () => applyFix(problem)));
  }

  return item;
}

function createItem(editor: CodeEditor, line: number, text: string): HTMLLIElement {
  const item = document.createElement("li");
  const place = createButton(`Line ${line}`, () => editor.goToLine(line));
  const content = document.createElement("pre");
  place.className = "line";
  content.textContent = text;
  item.append(place, content);
  return item;
}

function createButton(text: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = text;
  button.addEventListener("click", onClick);
  return button;
}

function showList(selector: string, items: readonly HTMLLIElement[], whenEmpty: string): void {
  const empty = document.createElement("li");
  empty.textContent = whenEmpty;
  findElement(selector).replaceChildren(...(items.length > 0 ? items : [empty]));
}

function showStatus(state: Status, text: string): void {
  status.dataset.state = state;
  status.textContent = text;
}

function findElement<T extends HTMLElement = HTMLElement>(selector: string): T {
  return document.querySelector<T>(selector)!;
}
