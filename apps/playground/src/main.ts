import { PostgreSQL, sql } from "@codemirror/lang-sql";
import { setupApiDrawer } from "./api-drawer";
import type { CheckResult, PlaygroundFiles } from "./checker/checker";
import type { CheckReply } from "./checker.worker";
import { CodeEditor } from "./editor";
import { type Example, examples } from "./examples";
import { type Fix, selectFixes } from "./fixes";
import { createShareLink, readShareLink } from "./share-link";
import { Splitter } from "./splitter";
import { SqlSuggestions } from "./sql-suggestions";
import { toggleTheme } from "./theme";

type Problems = Extract<CheckResult, { kind: "checked" }>["messages"];
type Problem = Problems[number];
type Status = "checking" | "problems" | "clean" | "held";

const TYPING_PAUSE_MS = 150;

const worker = new Worker(new URL("./checker.worker.ts", import.meta.url), { type: "module" });
const status = findElement("#status");
const exampleList = findElement<HTMLSelectElement>("#examples");
const share = findElement<HTMLButtonElement>("#share");
const shareLabel = findElement("#share span");
const suggestions = new SqlSuggestions();
let typing: ReturnType<typeof setTimeout> | undefined;
let problems: Problems | undefined;
let isSaveWanted = false;
let isHeld = false;

const schemaEditor = new CodeEditor({
  parent: findElement("#schema"),
  label: "Schema",
  language: sql({ dialect: PostgreSQL }),
  onChange: checkSoon,
});

const codeEditor = new CodeEditor({
  parent: findElement("#code"),
  label: "Queries",
  language: suggestions.extension,
  onChange: checkSoon,
});

for (const [group, members] of Map.groupBy(examples, ({ group }) => group)) {
  const list = document.createElement("optgroup");
  list.label = group;
  list.append(...members.map(createExample));
  exampleList.append(list);
}

exampleList.addEventListener("change", () => {
  isHeld = false;
  openFiles(examples[Number(exampleList.value)]);
});

share.addEventListener("click", async () => {
  const link = await createShareLink(readFiles(), location.href);
  history.replaceState(null, "", link);
  await navigator.clipboard.writeText(link);
  showCopied(true);
  setTimeout(() => showCopied(false), 1500);
});

for (const splitter of document.querySelectorAll<HTMLElement>(".splitter")) {
  new Splitter(splitter);
}

findElement("#theme").addEventListener("click", toggleTheme);

setupApiDrawer(findElement("#api"));

window.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key === "s") {
    event.preventDefault();
    fixAndFormat();
  }
});

window.addEventListener("hashchange", openSharedFiles);

worker.addEventListener("message", ({ data }: MessageEvent<CheckReply>) => {
  const { schema, code } = readFiles();

  if (data.files.schema === schema && data.files.code === code) {
    showReply(data);
  }
});

worker.addEventListener("error", ({ message }) => {
  showFailure(`The checker stopped: ${message}. Reload the page to start it again.`);
});

exampleList.value = "0";
openFiles(examples[0]);
void openSharedFiles();

async function openSharedFiles(): Promise<void> {
  const files = await readShareLink(location.href);

  if (files) {
    isHeld = true;
    openFiles(files);
    const { schema, code } = files;
    const index = examples.findIndex((each) => each.schema === schema && each.code === code);
    exampleList.value = String(index);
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
  problems = undefined;
  isSaveWanted = false;
  clearTimeout(typing);

  if (isHeld) {
    showHeld();
    return;
  }

  showStatus("checking", "Checking…");
  typing = setTimeout(() => worker.postMessage(readFiles()), TYPING_PAUSE_MS);
}

function showHeld(): void {
  schemaEditor.showDiagnostics([]);
  codeEditor.showDiagnostics([]);
  showResults([createRunPrompt()]);
  showStatus("held", "Not run");
}

function run(): void {
  isHeld = false;
  checkSoon();
}

function showReply(reply: CheckReply): void {
  if ("failure" in reply) {
    showFailure(reply.failure);
    return;
  }

  const { result, time } = reply;

  if (result.kind === "schema-error") {
    showSchemaError(result);
    return;
  }

  const { messages, tables, types } = result;
  problems = messages;
  suggestions.useTables(tables);
  schemaEditor.showDiagnostics([]);
  codeEditor.showDiagnostics(messages.map(toDiagnostic));

  const results = [
    ...messages.map((problem) => ({ line: problem.line, item: createProblem(problem) })),
    ...types
      .filter(({ isAccepted }) => isAccepted)
      .map(({ line, type }) => ({ line, item: createAccepted(line, type) })),
  ];

  showResults(results.toSorted((a, b) => a.line - b.line).map(({ item }) => item));

  const count = messages.length === 1 ? "1 problem" : `${messages.length} problems`;
  showStatus(messages.length > 0 ? "problems" : "clean", `${count}, ${Math.round(time)} ms`);

  if (isSaveWanted) {
    fixAndFormat();
  }
}

function showFailure(message: string): void {
  schemaEditor.showDiagnostics([]);
  codeEditor.showDiagnostics([]);
  showResults([createMessage(message)]);
  showStatus("problems", "SafeQL failed");
}

function showSchemaError(error: Extract<CheckResult, { kind: "schema-error" }>): void {
  const { message, position } = error;

  if (position === null) {
    schemaEditor.showDiagnostics([]);
    showResults([createMessage(message)]);
  } else {
    const line = schemaEditor.read().slice(0, position).split("\n").length;
    const to = schemaEditor.findWordEnd(position);
    schemaEditor.showDiagnostics([{ from: position, to, severity: "error", message }]);
    showResults([createItem(schemaEditor, line, message)]);
  }

  codeEditor.showDiagnostics([]);
  showStatus("problems", "The schema has an error");
}

function toDiagnostic(problem: Problem) {
  const { line, column, endLine = line, endColumn = column, message } = problem;

  return {
    from: codeEditor.toOffset(line, column),
    to: codeEditor.toOffset(endLine, endColumn),
    severity: "error" as const,
    message,
    actions: findFix(problem) ? [{ name: "Apply fix", apply: () => applyFix(problem) }] : [],
  };
}

function findFix({ fix, suggestions }: Problem): Fix | undefined {
  return fix ?? suggestions?.at(0)?.fix;
}

function applyFix(problem: Problem): void {
  if (!problems?.includes(problem)) {
    return;
  }

  codeEditor.applyFixes(selectFixes([{ fix: findFix(problem) }]));
}

function fixAndFormat(): void {
  isSaveWanted = !problems;

  if (problems) {
    void codeEditor.applyFixesAndFormat(selectFixes(problems));
  }
}

function showCopied(copied: boolean): void {
  share.toggleAttribute("data-copied", copied);
  shareLabel.textContent = copied ? "Copied" : "Copy link";
}

function createProblem(problem: Problem): HTMLLIElement {
  const item = createItem(codeEditor, problem.line, problem.message);

  if (findFix(problem)) {
    const button = createButton("Apply fix", () => applyFix(problem));
    button.className = "button";
    button.dataset.size = "small";
    item.append(button);
  }

  return item;
}

function createAccepted(line: number, type: string): HTMLLIElement {
  const item = createItem(codeEditor, line, type);
  item.toggleAttribute("data-accepted", true);
  return item;
}

function createItem(editor: CodeEditor, line: number, text: string): HTMLLIElement {
  const item = createMessage(text);
  const place = createButton(`Line ${line}`, () => editor.goToLine(line));
  place.className = "line";
  item.prepend(place);
  return item;
}

function createMessage(text: string): HTMLLIElement {
  const item = document.createElement("li");
  const content = document.createElement("pre");
  content.append(...text.split(/^(?=[-+] )|(?<=^[-+] .*\n)/m).map(createText));
  item.append(content);
  return item;
}

function createRunPrompt(): HTMLLIElement {
  const item = document.createElement("li");
  item.className = "empty prompt";
  const text = document.createElement("p");
  text.textContent =
    "This schema and these queries came from a shared link, so they run only when you ask.";
  const button = createButton("Run check", run);
  button.className = "button";
  button.prepend(createIcon());
  item.append(text, button);
  return item;
}

function createIcon(): HTMLElement {
  const icon = document.createElement("i");
  icon.className = "icon";
  icon.setAttribute("aria-hidden", "true");
  return icon;
}

function createText(text: string): Node {
  if (!/^[-+] /.test(text)) {
    return new Text(text);
  }

  const change = document.createElement("span");
  change.className = "change";
  change.dataset.change = text[0];
  change.textContent = text.trimEnd();
  return change;
}

function createExample(example: Example): HTMLOptionElement {
  return new Option(example.name, String(examples.indexOf(example)));
}

function createButton(text: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = text;
  button.addEventListener("click", onClick);
  return button;
}

function showResults(items: readonly HTMLLIElement[]): void {
  const empty = document.createElement("li");
  empty.className = "empty";
  empty.textContent = "No problems found.";
  findElement("#results").replaceChildren(...(items.length > 0 ? items : [empty]));
}

function showStatus(state: Status, text: string): void {
  status.dataset.state = state;
  status.textContent = text;
}

function findElement<T extends HTMLElement = HTMLElement>(selector: string): T {
  return document.querySelector<T>(selector)!;
}
