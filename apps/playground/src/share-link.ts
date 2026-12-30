import type { PlaygroundFiles } from "./checker/checker";

export async function createShareLink(files: PlaygroundFiles, page: string): Promise<string> {
  const text = new TextEncoder().encode(JSON.stringify(files));
  const bytes = await runThrough(text, new CompressionStream("deflate-raw"));
  const url = new URL(page);
  url.hash = toBase64Url(bytes);
  return url.href;
}

/** Returns `null` when the link has no files, or was cut short. */
export async function readShareLink(url: string): Promise<PlaygroundFiles | null> {
  try {
    const bytes = fromBase64Url(new URL(url).hash.slice(1));
    const text = await runThrough(bytes, new DecompressionStream("deflate-raw"));
    const { schema, code } = JSON.parse(new TextDecoder().decode(text)) as PlaygroundFiles;
    return typeof schema === "string" && typeof code === "string" ? { schema, code } : null;
  } catch {
    return null;
  }
}

async function runThrough(bytes: BufferSource, stream: GenericTransformStream) {
  const output = new Blob([bytes]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(output).arrayBuffer());
}

function toBase64Url(bytes: Uint8Array): string {
  const text = Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
  return btoa(text).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function fromBase64Url(encoded: string) {
  const text = atob(encoded.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(text, (character) => character.charCodeAt(0));
}
