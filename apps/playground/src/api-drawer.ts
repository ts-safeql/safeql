export type ApiFormat = "text" | "json";

export interface CurlToken {
  readonly text: string;
  readonly kind?:
    "command" | "flag" | "url" | "punctuation" | "key" | "string" | "number" | "literal";
}

export function setupApiDrawer(trigger: HTMLElement): void {
  const drawer = document.querySelector<HTMLDialogElement>("#api-drawer")!;
  const curl = drawer.querySelector<HTMLElement>("#api-curl")!;
  const response = drawer.querySelector<HTMLElement>("#api-response")!;
  const close = drawer.querySelector<HTMLButtonElement>("[data-close-drawer]")!;
  const segments = drawer.querySelectorAll<HTMLButtonElement>("[data-format]");

  let format: ApiFormat = "text";

  const render = () => {
    curl.replaceChildren(...curlTokens(location.origin, format).map(toNode));
    if (format === "json") {
      response.replaceChildren(...jsonTokens(exampleJson(location.origin)).map(toNode));
    } else {
      response.textContent = exampleText(location.origin);
    }
    for (const segment of segments) {
      segment.setAttribute("aria-pressed", String(segment.dataset.format === format));
    }
  };

  for (const segment of segments) {
    segment.addEventListener("click", () => {
      format = segment.dataset.format as ApiFormat;
      render();
    });
  }

  render();
  setupPresence(drawer, trigger, close);
}

function setupPresence(
  drawer: HTMLDialogElement,
  trigger: HTMLElement,
  close: HTMLButtonElement,
): void {
  const hasApi = () => new URLSearchParams(location.search).has("api");
  const show = () => drawer.open || drawer.showModal();
  const hide = () => drawer.open && drawer.close();
  const sync = () => (hasApi() ? show() : hide());

  trigger.addEventListener("click", (event) => {
    event.preventDefault();
    history.pushState({ api: true }, "", `${location.pathname}?api${location.hash}`);
    show();
  });

  const dismiss = () => {
    if (history.state?.api) {
      history.back();
    } else {
      history.replaceState(null, "", `${location.pathname}${location.hash}`);
      hide();
    }
  };

  close.addEventListener("click", dismiss);
  drawer.addEventListener("click", (event) => event.target === drawer && dismiss());
  drawer.addEventListener("cancel", (event) => {
    event.preventDefault();
    dismiss();
  });
  window.addEventListener("popstate", sync);

  sync();
}

export function curlTokens(origin: string, format: ApiFormat): CurlToken[] {
  return [
    { text: "curl", kind: "command" },
    { text: " " },
    { text: `${origin}/check`, kind: "url" },
    { text: " \\\n  " },
    ...(format === "json" ? header("Accept: application/json") : []),
    { text: "--data-urlencode", kind: "flag" },
    { text: " " },
    ...field("schema", "schema.sql"),
    { text: " \\\n  " },
    { text: "--data-urlencode", kind: "flag" },
    { text: " " },
    ...field("code", "query.ts"),
  ];
}

export function exampleJson(origin: string): string {
  return JSON.stringify(
    {
      problems: [
        { file: "code", line: 1, message: "Type annotation doesn't match…", isFixed: true },
      ],
      types: [],
      fixedCode: "sql<{ name: string | null }>`SELECT name FROM person`;",
      note: null,
      link: `${origin}/#…`,
    },
    null,
    2,
  );
}

export function exampleText(origin: string): string {
  return [
    "1 problem",
    "",
    "Line 1 (fixed below): Type annotation doesn't match the query (- annotation, + query):",
    "",
    "  {",
    "-   name: string;",
    "+   name: string | null;",
    "  }",
    "",
    "Fixed code",
    "",
    "sql<{ name: string | null }>`SELECT name FROM person`;",
    "",
    `Open in the playground: ${origin}/#…`,
  ].join("\n");
}

export function jsonTokens(json: string): CurlToken[] {
  const tokens: CurlToken[] = [];
  let i = 0;

  while (i < json.length) {
    const char = json[i];

    if (/\s/.test(char)) {
      const start = i;
      while (i < json.length && /\s/.test(json[i])) i++;
      tokens.push({ text: json.slice(start, i) });
    } else if (char === '"') {
      const start = i++;
      while (i < json.length && json[i] !== '"') i += json[i] === "\\" ? 2 : 1;
      i++;
      const text = json.slice(start, i);
      let after = i;
      while (after < json.length && /\s/.test(json[after])) after++;
      tokens.push({ text, kind: json[after] === ":" ? "key" : "string" });
    } else if (char >= "0" && char <= "9") {
      const start = i;
      while (i < json.length && /[0-9.]/.test(json[i])) i++;
      tokens.push({ text: json.slice(start, i), kind: "number" });
    } else if (
      json.startsWith("true", i) ||
      json.startsWith("false", i) ||
      json.startsWith("null", i)
    ) {
      const word = json.startsWith("false", i)
        ? "false"
        : json.startsWith("true", i)
          ? "true"
          : "null";
      tokens.push({ text: word, kind: "literal" });
      i += word.length;
    } else {
      tokens.push({ text: char, kind: "punctuation" });
      i++;
    }
  }

  return tokens;
}

function header(value: string): CurlToken[] {
  return [
    { text: "--header", kind: "flag" },
    { text: " " },
    { text: "'", kind: "punctuation" },
    { text: value },
    { text: "'", kind: "punctuation" },
    { text: " \\\n  " },
  ];
}

function field(name: string, file: string): CurlToken[] {
  return [{ text: name, kind: "key" }, { text: "@", kind: "punctuation" }, { text: file }];
}

function toNode({ text, kind }: CurlToken): Node {
  if (!kind) {
    return document.createTextNode(text);
  }

  const span = document.createElement("span");
  span.className = `tok-${kind}`;
  span.textContent = text;
  return span;
}
