import type { PlaygroundFiles } from "./checker/checker";

const ONE_MEGABYTE = 1024 * 1024;

/** Returns `null` when the files are larger than a link can carry back. */
export async function createShareLink(
  files: PlaygroundFiles,
  page: string,
): Promise<string | null> {
  const text = new TextEncoder().encode(JSON.stringify(files));
  if (text.length > ONE_MEGABYTE) {
    return null;
  }

  const bytes = await runThrough(text, new CompressionStream("deflate-raw"));
  const url = new URL(page);
  url.hash = toBase64Url(bytes);
  return url.href;
}

/** Returns `null` when the link has no files, was cut short, or unpacks past 1 MB. */
export async function readShareLink(url: string): Promise<PlaygroundFiles | null> {
  try {
    const bytes = fromBase64Url(new URL(url).hash.slice(1));
    const text = await runThrough(bytes, new DecompressionStream("deflate-raw"), ONE_MEGABYTE);
    const { schema, code } = JSON.parse(new TextDecoder().decode(text)) as PlaygroundFiles;
    return typeof schema === "string" && typeof code === "string" ? { schema, code } : null;
  } catch {
    return null;
  }
}

async function runThrough(bytes: BufferSource, stream: GenericTransformStream, budget = Infinity) {
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let read = await reader.read(); !read.done; read = await reader.read()) {
    size += read.value.length;
    if (size > budget) throw new RangeError("the shared link is too large");
    chunks.push(read.value);
  }
  const output = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}

function toBase64Url(bytes: Uint8Array): string {
  const text = Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
  return btoa(text).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function fromBase64Url(encoded: string) {
  const text = atob(encoded.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(text, (character) => character.charCodeAt(0));
}
