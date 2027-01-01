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
    expect(await readShareLink(link)).toEqual(files);
  });

  it("should give nothing for a link without files, or one that was cut short", async () => {
    // ARRANGE
    const link = await createShareLink(files, page);

    // ACT
    const results = await Promise.all([
      readShareLink("https://playground.test/"),
      readShareLink(link.slice(0, -10)),
    ]);

    // ASSERT
    expect(results).toEqual([null, null]);
  });

  it("should give nothing for a short link that decompresses into a huge payload", async () => {
    // ARRANGE
    const payload = 8 * 1024 * 1024;
    const link = await createShareLink({ schema: "a".repeat(payload), code: "" }, page);

    // ASSERT
    expect(link.length).toBeLessThan(payload / 100);
    expect(await readShareLink(link)).toBeNull();
  });
});
