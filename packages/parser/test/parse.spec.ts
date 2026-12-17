import { describe, expect, it } from "vitest";
import { ParseError, findParameters } from "../src/index";

describe("findParameters", () => {
  it("should find placeholders outside strings, quoted names and comments", () => {
    // ARRANGE
    const sql = `select 'é$1', "$1", $f$ $1 $f$, a$1 /* $1 */ -- $1\n, $02`;

    // ACT
    const parameters = findParameters(sql);

    // ASSERT
    expect(parameters).toEqual([{ number: 2, start: 53, end: 56 }]);
  });

  it("should count an unpaired surrogate as one character", () => {
    // ACT
    const error = readError(() => findParameters("select '\uDC00', 'open"));

    // ASSERT
    expect(error).toEqual({
      message: `unterminated quoted string at or near "'open"`,
      position: 13,
    });
  });

  it("should reject a UESCAPE character longer than one byte", () => {
    // ACT
    const error = readError(() => findParameters("select U&'é0041' uescape 'é', $1"));

    // ASSERT
    expect(error).toEqual({
      message: `invalid Unicode escape character at or near "'é'"`,
      position: 26,
    });
  });

  it(
    "should read a long dashed comment after a string without slowing down",
    { timeout: 1000 },
    () => {
      // ARRANGE
      const sql = `select $1, 'x' ${"-".repeat(46)}`;

      // ACT
      const parameters = findParameters(sql);

      // ASSERT
      expect(parameters).toEqual([{ number: 1, start: 7, end: 9 }]);
    },
  );

  it("should report text the scanner rejects", () => {
    // ACT
    const error = readError(() => findParameters("select $1, 'open"));

    // ASSERT
    expect(error).toEqual({
      message: `unterminated quoted string at or near "'open"`,
      position: 12,
    });
  });
});

function readError(run: () => unknown) {
  try {
    run();
  } catch (error) {
    if (error instanceof ParseError) {
      return { message: error.message, position: error.position };
    }

    throw error;
  }

  throw new Error("expected an error");
}
