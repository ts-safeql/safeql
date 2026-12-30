import type { PlaygroundFiles } from "./checker/checker";

export interface CurlToken {
  readonly text: string;
  readonly kind?: "command" | "flag" | "url" | "punctuation" | "key";
}

export function setupApiDrawer(trigger: HTMLElement, readFiles: () => PlaygroundFiles): void {
  const drawer = document.querySelector<HTMLDialogElement>("#api-drawer")!;
  const curl = drawer.querySelector<HTMLElement>("#api-curl")!;
  const copy = drawer.querySelector<HTMLButtonElement>("#api-copy")!;
  const close = drawer.querySelector<HTMLButtonElement>("[data-close-drawer]")!;

  trigger.addEventListener("click", (event) => {
    event.preventDefault();
    curl.replaceChildren(...curlTokens(readFiles(), location.origin).map(toNode));
    drawer.showModal();
  });

  close.addEventListener("click", () => drawer.close());

  drawer.addEventListener("click", (event) => {
    if (event.target === drawer) {
      drawer.close();
    }
  });

  copy.addEventListener("click", async () => {
    await navigator.clipboard.writeText(curl.textContent ?? "");
    copy.textContent = "Copied";
    setTimeout(() => (copy.textContent = "Copy"), 1500);
  });
}

export function curlTokens({ schema, code }: PlaygroundFiles, origin: string): CurlToken[] {
  return [
    { text: "curl", kind: "command" },
    { text: " " },
    { text: `${origin}/check`, kind: "url" },
    { text: " \\\n  " },
    { text: "--data-urlencode", kind: "flag" },
    { text: " " },
    ...field("schema", schema),
    { text: " \\\n  " },
    { text: "--data-urlencode", kind: "flag" },
    { text: " " },
    ...field("code", code),
  ];
}

function field(name: string, value: string): CurlToken[] {
  const escaped = value.replaceAll("'", "'\\''");
  return [
    { text: "'", kind: "punctuation" },
    { text: name, kind: "key" },
    { text: "=", kind: "punctuation" },
    { text: escaped },
    { text: "'", kind: "punctuation" },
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
