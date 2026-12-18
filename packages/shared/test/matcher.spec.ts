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
    ["sql?", "sql𝒜", true],
  ])("should match glob %s against %s", (pattern, text, expected) => {
    // ACT
    const matched = doesMatchPattern({ pattern, text });

    // ASSERT
    assert.equal(matched, expected);
  });

  it.each([
    ["sql.+(type\\(*\\)|unsafe)", "sql.type(z.string())", true],
    ["sql.+(type\\(*\\)|unsafe)", "sql.unsafe", true],
    ["sql.+(type\\(*\\)|unsafe)", "sql.fragment", false],
    ["?(client.)sql", "client.sql", true],
    ["?(client.)sql", "sql", true],
    ["?(client.)sql", "pool.sql", false],
    ["db.!(raw)", "db.sql", true],
    ["db.!(raw)", "db.raw", false],
    ["db.@(!(raw)).sql", "db.rawQuery.sql", true],
    ["db.@(!(raw)).sql", "db.raw.sql", false],
    ["db.!(raw)*", "db.sql", true],
    ["db.!(raw)*", "db.raw", false],
    ["sql*(", "sqlQuery(", true],
    ["@(db|tx).*(sql)", "tx.", true],
  ])("should match the group in %s against %s", (pattern, text, expected) => {
    // ACT
    const matched = doesMatchPattern({ pattern, text });

    // ASSERT
    assert.equal(matched, expected);
  });

  it.each([
    ["sql[12]", "sql1", true],
    ["sql[12]", "sql3", false],
    ["sql[!12]", "sql3", true],
    ["string[]", "string[]", true],
    ["sql[[:digit:]]", "sql1", true],
    ["sql[![:digit:]]", "sql1", false],
    ["sql[[:print:]]", "sqlX", true],
    ["sql[![:graph:]]", "sqlX", false],
    ["sql[[:ascii:]]", "sql𝒜", false],
    ["sql[[:alpha:]]", "sql𝒜", true],
    ["sql[𝒜b]", "sql𝒜", true],
    ["sql[a\\-z]", "sql-", true],
    ["sql[a\\-z]", "sqlq", false],
    ["sql[\\]]", "sql]", true],
  ])("should match the brackets in %s against %s", (pattern, text, expected) => {
    // ACT
    const matched = doesMatchPattern({ pattern, text });

    // ASSERT
    assert.equal(matched, expected);
  });

  it("should give up quickly on a pattern with many wildcards", { timeout: 1000 }, () => {
    // ARRANGE
    const pattern = "*a".repeat(12) + "*b";
    const text = "a".repeat(60) + "c";

    // ACT
    const matched = doesMatchPattern({ pattern, text });

    // ASSERT
    assert.equal(matched, false);
  });

  it("should match a pattern with many brace groups", () => {
    // ARRANGE
    const pattern = "{a,b}".repeat(28);
    const text = "a".repeat(28);

    // ACT
    const matched = doesMatchPattern({ pattern, text });

    // ASSERT
    assert.equal(matched, true);
  });

  it("should give up quickly on a pattern with many unclosed groups", { timeout: 1000 }, () => {
    // ARRANGE
    const pattern = "{a@(b".repeat(30) + "{".repeat(30);
    const text = "{a@(b".repeat(30) + "{".repeat(30);

    // ACT
    const matched = doesMatchPattern({ pattern, text });

    // ASSERT
    assert.equal(matched, true);
  });

  it("should give up quickly on nested repeated groups", { timeout: 1000 }, () => {
    // ARRANGE
    const pattern = "sql" + "*(".repeat(32) + "x" + ")".repeat(32);

    // ACT
    const matched = doesMatchPattern({ pattern, text: "sql" });

    // ASSERT
    assert.equal(matched, true);
  });

  it.each([
    ["!sql", "query", true],
    ["!sql", "sql", false],
    ["{sql}", "{sql}", true],
    ["{ value: {Foo,Bar}; }", "{ value: Bar; }", true],
    ["db.{@,+}(sql|query)", "db.sql", true],
    ["db.!(raw){Query,OtherQuery}", "db.rawOtherQuery", true],
    ["sql𝒜", "sql𝒜", true],
    ["db.*", "db.a/b", true],
    ["Parameter<*>", "Parameter<\n  string\n>", true],
  ])("should match %s against %s as %s", (pattern, text, expected) => {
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
