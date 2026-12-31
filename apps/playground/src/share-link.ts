import { deflateSync, inflateSync, strFromU8, strToU8 } from "fflate";
import type { PlaygroundFiles } from "./checker/checker";

export function createShareLink({ schema, code }: PlaygroundFiles, page: string): string {
  const url = new URL(page);
  url.hash = toBase64Url(deflateSync(strToU8(JSON.stringify({ schema, code }))));
  return url.href;
}

/** Returns `null` when the link has no files, or was cut short. */
export function readShareLink(link: string): PlaygroundFiles | null {
  try {
    const bytes = fromBase64Url(new URL(link).hash.slice(1));
    const { schema, code } = JSON.parse(strFromU8(inflateSync(bytes))) as PlaygroundFiles;
    return typeof schema === "string" && typeof code === "string" ? { schema, code } : null;
  } catch {
    return null;
  }
}

function toBase64Url(bytes: Uint8Array): string {
  const encoded = btoa(strFromU8(bytes, true));
  return encoded.replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function fromBase64Url(encoded: string): Uint8Array {
  return strToU8(atob(encoded.replaceAll("-", "+").replaceAll("_", "/")), true);
}
