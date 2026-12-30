export interface CurlToken {
  readonly text: string;
  readonly kind?: "command" | "flag" | "url" | "punctuation" | "key";
}

export function setupApiDrawer(trigger: HTMLElement): void {
  const drawer = document.querySelector<HTMLDialogElement>("#api-drawer")!;
  const curl = drawer.querySelector<HTMLElement>("#api-curl")!;
  const close = drawer.querySelector<HTMLButtonElement>("[data-close-drawer]")!;

  curl.replaceChildren(...curlTokens(location.origin).map(toNode));

  trigger.addEventListener("click", (event) => {
    event.preventDefault();
    drawer.showModal();
  });

  close.addEventListener("click", () => drawer.close());

  drawer.addEventListener("click", (event) => {
    if (event.target === drawer) {
      drawer.close();
    }
  });
}

export function curlTokens(origin: string): CurlToken[] {
  return [
    { text: "curl", kind: "command" },
    { text: " " },
    { text: `${origin}/check`, kind: "url" },
    { text: " \\\n  " },
    { text: "--data-urlencode", kind: "flag" },
    { text: " " },
    ...field("schema", "schema.sql"),
    { text: " \\\n  " },
    { text: "--data-urlencode", kind: "flag" },
    { text: " " },
    ...field("code", "query.ts"),
  ];
}

function field(name: string, file: string): CurlToken[] {
  return [
    { text: name, kind: "key" },
    { text: "@", kind: "punctuation" },
    { text: file },
  ];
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
