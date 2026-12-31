import { javascript } from "@codemirror/lang-javascript";
import { PostgreSQL, sql } from "@codemirror/lang-sql";
import type { Diagnostic } from "@codemirror/lint";
import { ApiDrawer } from "./api-drawer";
import type { CheckResult, PlaygroundFiles } from "./checker/checker";
import type { CheckReply } from "./checker.worker";
import { CodeEditor, findLineStart, findRange } from "./editor";
import { examples } from "./examples";
import { type CheckState, LiveChecker } from "./live-checker";
import { createShareLink, readShareLink } from "./share-link";

type SchemaError = Extract<CheckResult, { kind: "schema-error" }>;
type Problems = Extract<CheckResult, { kind: "checked" }>["messages"];
type Problem = Problems[number];

type Status = "checking" | "clean" | "problems";

interface PageResult {
  readonly status: string;
  readonly isClean?: boolean;
  readonly types?: readonly HTMLLIElement[];
  readonly problems?: readonly HTMLLIElement[];
  readonly schemaMarks?: readonly Diagnostic[];
  readonly codeMarks?: readonly Diagnostic[];
}

const LABEL_MS = 2000;

const worker = new Worker(new URL("./checker.worker.ts", import.meta.url), { type: "module" });
const exampleList = findElement<HTMLSelectElement>("#examples");
const shareButton = findElement("#share");
const liveChecker = new LiveChecker(worker, showState);
let fixable: Problems = [];
let labelReset: ReturnType<typeof setTimeout> | undefined;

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

exampleList.append(...examples.map(({ name }) => createElement("option", name)));
exampleList.addEventListener("change", () => openExample(exampleList.value));
shareButton.addEventListener("click", shareFiles);
window.addEventListener("hashchange", openSharedFiles);

openExample(examples[0].name);
openSharedFiles();

if (import.meta.env.MODE === "vercel") {
  new ApiDrawer(findElement("#api-drawer"), findElement("#api"));
}

function openExample(name: string): void {
  exampleList.value = name;
  openFiles(examples.find((example) => example.name === name)!);
}

function openSharedFiles(): void {
  const files = readShareLink(location.href);

  if (files) {
    exampleList.selectedIndex = 0;
    openFiles(files);
  }
}

async function shareFiles(): Promise<void> {
  const link = createShareLink(readFiles(), location.href);
  const label = readShareLink(link) ? await copyLink(link) : "Too much text for a link";
  shareButton.textContent = label;
  clearTimeout(labelReset);
  labelReset = setTimeout(() => (shareButton.textContent = "Copy link"), LABEL_MS);
}

async function copyLink(link: string): Promise<string> {
  history.replaceState(null, "", link);

  try {
    await navigator.clipboard.writeText(link);
    return "Copied";
  } catch {
    return "Copy it from the address bar";
  }
}

function openFiles({ schema, code }: PlaygroundFiles): void {
  schemaEditor.write(schema);
  codeEditor.write(code);
}

function readFiles(): PlaygroundFiles {
  return { schema: schemaEditor.read(), code: codeEditor.read() };
}

function checkFiles(): void {
  liveChecker.check(readFiles());
}

function showState(state: CheckState): void {
  fixable = [];

  if (state === "checking") {
    showStatus("checking", "Checking…");
  } else if (state === "stopped") {
    showStatus("problems", "The checker stopped. Reload the page to start it again.");
  } else {
    showReply(state);
  }
}

function showReply(reply: CheckReply): void {
  if ("failure" in reply) {
    showResult({ status: `SafeQL failed: ${reply.failure}` });
  } else if (reply.result.kind === "schema-error") {
    showSchemaError(reply.result);
  } else {
    const { messages, types } = reply.result;
    const count = messages.length === 1 ? "1 problem" : `${messages.length} problems`;
    const code = codeEditor.read();
    const marks = messages.map((problem) => createMark(code, problem));
    fixable = messages;

    showResult({
      status: `${count}, ${Math.round(reply.time)} ms`,
      isClean: messages.length === 0,
      types: types.map(({ line, type }) => {
        return createItem(type, createLineButton(codeEditor, findLineStart(code, line)));
      }),
      problems: messages.map((problem, index) => createProblem(problem, marks[index].from)),
      codeMarks: marks,
    });
  }
}

function showSchemaError({ message, position }: SchemaError): void {
  const status = "The schema has an error";

  if (position === null) {
    showResult({ status, problems: [createItem(message)] });
    return;
  }

  showResult({
    status,
    problems: [createItem(message, createLineButton(schemaEditor, position))],
    schemaMarks: [{ from: position, to: position + 1, severity: "error", message }],
  });
}

function showResult(result: PageResult): void {
  const {
    status,
    isClean = false,
    types = [],
    problems = [],
    schemaMarks = [],
    codeMarks = [],
  } = result;
  showStatus(isClean ? "clean" : "problems", status);
  findElement("#types").replaceChildren(...types);
  findElement("#problems").replaceChildren(...problems);
  schemaEditor.showMarks(schemaMarks);
  codeEditor.showMarks(codeMarks);
}

function createMark(code: string, problem: Problem): Diagnostic {
  return {
    ...findRange(code, problem),
    severity: problem.severity === 1 ? "warning" : "error",
    message: problem.message,
    actions: problem.fix ? [{ name: "Apply fix", apply: () => applyFix(problem) }] : [],
  };
}

function createProblem(problem: Problem, offset: number): HTMLLIElement {
  const item = createItem(problem.message, createLineButton(codeEditor, offset));

  if (problem.fix) {
    item.append(createButton("Apply fix", () => applyFix(problem)));
  }

  return item;
}

function applyFix(problem: Problem): void {
  if (problem.fix && fixable.includes(problem)) {
    codeEditor.replace(...problem.fix.range, problem.fix.text);
  }
}

function createItem(text: string, ...buttons: readonly HTMLButtonElement[]): HTMLLIElement {
  const item = createElement("li");
  item.append(...buttons, createElement("pre", text));
  return item;
}

function createLineButton(editor: CodeEditor, offset: number): HTMLButtonElement {
  return createButton(`Line ${editor.getLine(offset)}`, () => editor.goTo(offset));
}

function createButton(text: string, onClick: () => void): HTMLButtonElement {
  const button = createElement("button", text);
  button.type = "button";
  button.addEventListener("click", onClick);
  return button;
}

function createElement<Tag extends keyof HTMLElementTagNameMap>(tag: Tag, text = "") {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}

function showStatus(state: Status, text: string): void {
  const status = findElement("#status");
  status.dataset.state = state;
  status.textContent = text;
}

function findElement<T extends HTMLElement = HTMLElement>(selector: string): T {
  return document.querySelector<T>(selector)!;
}
