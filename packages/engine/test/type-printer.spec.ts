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
});
