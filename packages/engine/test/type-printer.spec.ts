import dedent from "dedent";
import { describe, expect, it } from "vitest";
import { printType } from "../src/index";

describe("printType", () => {
  it("should keep a short type on one line", () => {
    expect(printType("{ id: number; name: string }[]")).toBe("{ id: number; name: string }[]");
  });

  it("should give each column of a long type its own line", () => {
    // ACT
    const printed = printType(
      "{ id: number; name: string; bio: string | null; role: 'owner' | 'editor'; joined_at: Date }[]",
    );

    // ASSERT
    expect(printed).toBe(dedent`
      {
        id: number;
        name: string;
        bio: string | null;
        role: 'owner' | 'editor';
        joined_at: Date;
      }[]
    `);
  });

  it("should break a long object inside a column, and keep a short one on its line", () => {
    // ACT
    const printed = printType(
      "{ id: number; size: { width: number }; address: { street: string; city: string; postal_code: string; country: string } | null }",
    );

    // ASSERT
    expect(printed).toBe(dedent`
      {
        id: number;
        size: { width: number };
        address: {
          street: string;
          city: string;
          postal_code: string;
          country: string;
        } | null;
      }
    `);
  });

  it("should break only the long types of a union", () => {
    // ACT
    const printed = printType(
      "{ id: number }[] | { id: number; name: string; bio: string | null; joined_at: Date }[]",
    );

    // ASSERT
    expect(printed).toBe(dedent`
      { id: number }[] | {
        id: number;
        name: string;
        bio: string | null;
        joined_at: Date;
      }[]
    `);
  });

  it("should keep the parentheses of a long branded type in an array", () => {
    // ARRANGE
    const ids =
      "(string & { readonly __brand: 'OrganizationMemberId'; readonly __type?: string })[]";

    // ACT
    const printed = printType(`{ id: number; member_ids: ${ids} }`);

    // ASSERT
    expect(printed).toBe(dedent`
      {
        id: number;
        member_ids: ${ids};
      }
    `);
  });

  it("should keep the parentheses of a function in a long union", () => {
    // ACT
    const printed = printType(
      "(() => string) | { id: number; name: string; bio: string | null; joined_at: Date }",
    );

    // ASSERT
    expect(printed).toBe(dedent`
      (() => string) | {
        id: number;
        name: string;
        bio: string | null;
        joined_at: Date;
      }
    `);
  });

  it("should keep the parentheses of a long union in an array", () => {
    // ACT
    const printed = printType(
      "({ id: number; name: string; bio: string | null; joined_at: Date } | null)[]",
    );

    // ASSERT
    expect(printed).toBe(dedent`
      ({
        id: number;
        name: string;
        bio: string | null;
        joined_at: Date;
      } | null)[]
    `);
  });

  it("should give each column of a long row in a tuple its own line", () => {
    // ACT
    const printed = printType(
      "[{ id: number; name: string; bio: string | null; joined_at: Date }[], number]",
    );

    // ASSERT
    expect(printed).toBe(dedent`
      [{
        id: number;
        name: string;
        bio: string | null;
        joined_at: Date;
      }[], number]
    `);
  });

  it("should keep the names of the parts of a long tuple", () => {
    // ACT
    const printed = printType(
      "[rows: { id: number; name: string; bio: string | null; joined_at: Date }[], count: number]",
    );

    // ASSERT
    expect(printed).toBe(dedent`
      [rows: {
        id: number;
        name: string;
        bio: string | null;
        joined_at: Date;
      }[], count: number]
    `);
  });

  it("should keep the line breaks in a column name escaped", () => {
    // ACT
    const printed = printType(
      String.raw`{ id: number; 'first\nfield': string; 'second\r\nfield': string | null }`,
    );

    // ASSERT
    expect(printed).toBe(
      [
        "{",
        "  id: number;",
        String.raw`  'first\nfield': string;`,
        String.raw`  'second\r\nfield': string | null;`,
        "}",
      ].join("\n"),
    );
  });
});
