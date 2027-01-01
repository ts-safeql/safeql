import { describe, expect, it } from "vitest";
import { createShareLink, readShareLink } from "../src/share-link";

const files = { schema: "CREATE TABLE person (name text);", code: "sql`SELECT 'é 😀'`;" };
const page = "https://playground.test/?a=1#old";

describe("share link", () => {
  it("should give back the files it was made from", async () => {
    // ACT
    const link = await createShareLink(files, page);

    // ASSERT
    expect(link).toMatch(/^https:\/\/playground\.test\/\?a=1#[\w-]+$/);
    expect(await readShareLink(link!)).toEqual(files);
  });

  it("should give nothing for a link without files, or one that was cut short", async () => {
    // ARRANGE
    const link = (await createShareLink(files, page))!;

    // ACT
    const results = await Promise.all([
      readShareLink("https://playground.test/"),
      readShareLink(link.slice(0, -10)),
    ]);

    // ASSERT
    expect(results).toEqual([null, null]);
  });

  it("should carry back files that are large but under the limit", async () => {
    // ARRANGE
    const large = { schema: "x".repeat(900 * 1024), code: "" };

    // ACT
    const link = await createShareLink(large, page);

    // ASSERT
    expect(link).not.toBeNull();
    expect(await readShareLink(link!)).toEqual(large);
  });

  it("should make no link for files that a link can't carry back", async () => {
    // ACT, ASSERT
    expect(
      await createShareLink({ schema: "x".repeat(2 * 1024 * 1024), code: "" }, page),
    ).toBeNull();
  });

  it("should give nothing for a short link that decompresses into a huge payload", async () => {
    // ARRANGE
    const validFiles = JSON.stringify({ schema: "a".repeat(8 * 1024 * 1024), code: "" });
    const bomb = await craftLink(validFiles);

    // ASSERT
    expect(bomb.length).toBeLessThan(100_000);
    expect(await readShareLink(bomb)).toBeNull();
  });
});

/** Builds a link by hand, to make one larger than `createShareLink` would ever produce. */
async function craftLink(content: string): Promise<string> {
  const input = new Blob([new TextEncoder().encode(content)]).stream();
  const output = input.pipeThrough(new CompressionStream("deflate-raw"));
  const bytes = new Uint8Array(await new Response(output).arrayBuffer());
  const base64 = btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
  const url = new URL(page);
  url.hash = base64.replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  return url.href;
}
