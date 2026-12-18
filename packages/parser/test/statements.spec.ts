import dedent from "dedent";
import { describe, expect, it } from "vitest";
import { splitStatements } from "./statements";

describe("splitStatements", () => {
  it("should keep a routine whole after a comment", () => {
    // ARRANGE
    const routine = dedent`
      -- SQL-standard body
      /* two statements */
      create procedure save() language sql
      begin atomic
        insert into member values (1);
        insert into member values (2);
      end;
    `;

    // ACT
    const statements = splitStatements(`${routine}\nselect 1;`);

    // ASSERT
    expect(statements).toEqual([routine, "select 1;"]);
  });
});
