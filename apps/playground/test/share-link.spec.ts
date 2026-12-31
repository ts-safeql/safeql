import { randomBytes } from "node:crypto";
import dedent from "dedent";
import { describe, expect, it } from "vitest";
import { createShareLink, readShareLink } from "../src/share-link";

const page = "https://playground.test/?a=1";

const files = {
  schema: dedent`
    CREATE TABLE person (
      name text NOT NULL DEFAULT 'é 🐘'
    );
  `,
  code: "sql`SELECT name FROM person`;",
};

const textThatHardlyCompresses = randomBytes(2e6).toString("hex");

describe("share link", () => {
  it("should give back the files it was made from", () => {
    // ACT
    const link = createShareLink(files, page);

    // ASSERT
    expect(readShareLink(link)).toEqual(files);
  });

  it("should give back empty files", () => {
    // ACT
    const link = createShareLink({ schema: "", code: "" }, page);

    // ASSERT
    expect(readShareLink(link)).toEqual({ schema: "", code: "" });
  });

  it("should replace the files of the page's own link, with nothing that a chat app would cut", () => {
    // ARRANGE
    const oldLink = createShareLink({ schema: "", code: "" }, page);

    // ACT
    const link = createShareLink(files, oldLink);

    // ASSERT
    expect(link).toMatch(/^https:\/\/playground\.test\/\?a=1#[\w-]+$/);
    expect(readShareLink(link)).toEqual(files);
  });

  it.each([
    ["has no files", page],
    ["has an empty hash", `${page}#`],
    ["was cut short", createShareLink(files, page).slice(0, -10)],
    ["has a hash of something else", `${page}#getting-started`],
    ["has a hash that isn't Base64", `${page}#%%%`],
    ["is too long", createShareLink({ schema: textThatHardlyCompresses, code: "" }, page)],
    ["unpacks into too much text", createShareLink({ schema: "a".repeat(5e6), code: "" }, page)],
    ["has other data", createShareLink({ schema: 1, code: null } as never, page)],
  ])("should give nothing for a link that %s", (_, link) => {
    // ACT
    const result = readShareLink(link);

    // ASSERT
    expect(result).toBeNull();
  });
});
