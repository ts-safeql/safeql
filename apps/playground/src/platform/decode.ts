import { inflateSync } from "fflate";

export function decode(text: string): Int32Array {
  const compressed = Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
  const bytes = inflateSync(compressed);
  return new Int32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
}
