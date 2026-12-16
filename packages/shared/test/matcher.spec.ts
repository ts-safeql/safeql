import assert from "assert";
import { describe, it } from "vitest";
import { doesMatchPattern } from "../src/index";

describe("doesMatchPattern", () => {
  it.each([
    ["sql*", "sqlQuery", true],
    ["sql*", "other", false],
    ["{sql,query}*", "queryUsers", true],
    ["{sql,query}*", "other", false],
    ["sql?", "sql1", true],
    ["sql?", "sql12", false],
  ])("should match glob %s against %s", (pattern, text, expected) => {
    // ACT
    const matched = doesMatchPattern({ pattern, text });

    // ASSERT
    assert.equal(matched, expected);
  });

  it.each([
    ["sql.*", "sqlQuery", true],
    ["sql.*", "prefixsqlQuery", false],
  ])("should anchor regex %s against %s", (regex, text, expected) => {
    // ACT
    const matched = doesMatchPattern({ pattern: { regex }, text });

    // ASSERT
    assert.equal(matched, expected);
  });
});
