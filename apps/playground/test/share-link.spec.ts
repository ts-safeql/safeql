import { beforeEach, describe, expect, it, vi } from "vitest";
import { createShareLink, readShareLink } from "../src/share-link";

const files = { schema: "CREATE TABLE person (name text);", code: "sql`SELECT 'é 😀'`;" };

describe("share link", () => {
  beforeEach(() => {
    vi.stubGlobal("location", { href: "https://playground.test/?a=1#old" });
  });

  it("should give back the files it was made from", async () => {
    // ACT
    const link = await createShareLink(files);

    // ASSERT
    expect(link).toMatch(/^https:\/\/playground\.test\/\?a=1#[\w-]+$/);
    expect(await readShareLink(link)).toEqual(files);
  });

  it("should give nothing for a link without files, or one that was cut short", async () => {
    // ARRANGE
    const link = await createShareLink(files);

    // ACT
    const results = await Promise.all([
      readShareLink("https://playground.test/"),
      readShareLink(link.slice(0, -10)),
    ]);

    // ASSERT
    expect(results).toEqual([null, null]);
  });
});
