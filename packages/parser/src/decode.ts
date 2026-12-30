import { inflateRawSync } from "node:zlib";

/** Reads a table that the generator compressed. */
export function decode(text: string): Int32Array {
  const bytes = inflateRawSync(Buffer.from(text, "base64"));
  return new Int32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
}
