import { type Answer, formatAnswer } from "./api/answer";

const TOKENS = new RegExp(
  [
    /(?<key>"\w+")(?=:)/,
    /(?<string>"(?:\\.|[^"\\])*"|'[^']*')/,
    /(?<keyword>^curl|\btrue\b)/,
    /(?<flag>--[\w-]+)/,
    /(?<url>https?:\S+)/,
    /(?<number>\b\d+\b)/,
  ]
    .map(({ source }) => source)
    .join("|"),
  "g",
);

export class ApiDrawer {
  constructor(
    private readonly drawer: HTMLDialogElement,
    button: HTMLButtonElement,
  ) {
    button.hidden = false;
    button.addEventListener("click", () => this.open());
    drawer.addEventListener("close", () => replaceSearch(""));
    drawer.addEventListener("change", () => this.showExample());
    this.showExample();

    if (new URLSearchParams(location.search).has("api")) {
      this.open();
    }
  }

  private open(): void {
    replaceSearch("?api");
    this.drawer.showModal();
  }

  private showExample(): void {
    const isJson = this.drawer.querySelector<HTMLInputElement>("[value=json]")!.checked;
    const answer = createExampleAnswer();

    this.show("#api-request", highlight(createRequest(isJson)));
    this.show(
      "#api-response",
      isJson ? highlight(JSON.stringify(answer, null, 2)) : [formatAnswer(answer)],
    );
  }

  private show(selector: string, content: readonly (string | Node)[]): void {
    this.drawer.querySelector(selector)!.replaceChildren(...content);
  }
}

function replaceSearch(search: string): void {
  history.replaceState(null, "", `${location.pathname}${search}${location.hash}`);
}

function createRequest(isJson: boolean): string {
  return [
    `curl ${location.origin}/check`,
    ...(isJson ? ["--header 'Accept: application/json'"] : []),
    "--data-urlencode 'schema=CREATE TABLE person (id int NOT NULL, name text);'",
    "--data-urlencode 'code=sql<{ name: string }>`SELECT name FROM person`;'",
  ].join(" \\\n  ");
}

function createExampleAnswer(): Answer {
  return {
    problems: [
      {
        file: "code",
        line: 1,
        message: [
          "Type annotation doesn't match the query (- annotation, + query):\n",
          "  {",
          "-   name: string;",
          "+   name: string | null;",
          "  }",
        ].join("\n"),
        isFixed: true,
      },
    ],
    types: [{ line: 1, type: "{ name: string | null }" }],
    fixedCode: "sql<{ name: string | null }>`SELECT name FROM person`;",
    link: `${location.origin}/#…`,
  };
}

function highlight(text: string): (string | Node)[] {
  const parts: (string | Node)[] = [];
  let end = 0;

  for (const { index, groups, 0: token } of text.matchAll(TOKENS)) {
    const element = document.createElement("span");
    element.className = Object.keys(groups!).find((kind) => groups![kind] !== undefined)!;
    element.textContent = token;
    parts.push(text.slice(end, index), element);
    end = index + token.length;
  }

  return [...parts, text.slice(end)];
}
