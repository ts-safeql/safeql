import type { PlaygroundFiles } from "./checker/checker";

export function setupApiDrawer(trigger: HTMLElement, readFiles: () => PlaygroundFiles): void {
  const drawer = document.querySelector<HTMLDialogElement>("#api-drawer")!;
  const curl = drawer.querySelector<HTMLElement>("#api-curl")!;
  const copy = drawer.querySelector<HTMLButtonElement>("#api-copy")!;
  const close = drawer.querySelector<HTMLButtonElement>("[data-close-drawer]")!;

  trigger.addEventListener("click", (event) => {
    event.preventDefault();
    curl.textContent = buildCurl(readFiles(), location.origin);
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

export function buildCurl({ schema, code }: PlaygroundFiles, origin: string): string {
  return [
    `curl ${origin}/check \\`,
    `  --data-urlencode ${quote(`schema=${schema}`)} \\`,
    `  --data-urlencode ${quote(`code=${code}`)}`,
  ].join("\n");
}

function quote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}
