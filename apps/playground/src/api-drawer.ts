import type { PlaygroundFiles } from "./checker/checker";
import type { ApiReply } from "./checker.worker";

type RunApiRequest = (files: PlaygroundFiles, json: boolean) => Promise<ApiReply>;

export function setupApiDrawer(
  trigger: HTMLElement,
  readFiles: () => PlaygroundFiles,
  runApiRequest: RunApiRequest,
): void {
  const drawer = find<HTMLDialogElement>("#api-drawer");
  const schema = find<HTMLTextAreaElement>("#api-schema");
  const code = find<HTMLTextAreaElement>("#api-code");
  const send = find<HTMLButtonElement>("#api-send");
  const response = find("#api-response");
  const status = find("#api-status");
  const body = find("#api-body");
  const curl = find("#api-curl");
  const copy = find<HTMLButtonElement>("#api-copy");
  const close = drawer.querySelector<HTMLButtonElement>("[data-close-drawer]")!;

  const readRequest = (): PlaygroundFiles => ({ schema: schema.value, code: code.value });
  const isJson = () => drawer.querySelector<HTMLInputElement>("[value=json]")!.checked;

  const showCurl = () => (curl.textContent = buildCurl(readRequest(), location.origin, isJson()));

  trigger.addEventListener("click", (event) => {
    event.preventDefault();
    const files = readFiles();
    schema.value = files.schema;
    code.value = files.code;
    response.hidden = true;
    showCurl();
    drawer.showModal();
  });

  close.addEventListener("click", () => drawer.close());

  drawer.addEventListener("click", (event) => {
    if (event.target === drawer) {
      drawer.close();
    }
  });

  drawer.addEventListener("input", showCurl);

  send.addEventListener("click", async () => {
    send.disabled = true;
    send.textContent = "Sending…";

    const reply = await runApiRequest(readRequest(), isJson());

    status.textContent = String(reply.status);
    status.dataset.ok = String(reply.status < 400);
    body.textContent = reply.body;
    response.hidden = false;
    send.disabled = false;
    send.textContent = "Send";
  });

  copy.addEventListener("click", async () => {
    await navigator.clipboard.writeText(curl.textContent ?? "");
    copy.textContent = "Copied";
    setTimeout(() => (copy.textContent = "Copy"), 1500);
  });
}

export function buildCurl({ schema, code }: PlaygroundFiles, origin: string, json: boolean): string {
  return [
    `curl ${origin}/check \\`,
    ...(json ? [`  -H ${quote("Accept: application/json")} \\`] : []),
    `  --data-urlencode ${quote(`schema=${schema}`)} \\`,
    `  --data-urlencode ${quote(`code=${code}`)}`,
  ].join("\n");
}

function quote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function find<T extends HTMLElement = HTMLElement>(selector: string): T {
  return document.querySelector<T>(selector)!;
}
