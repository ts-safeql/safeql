import { rules } from "@ts-safeql/eslint-plugin";
import { createPluginRuleTester, usePluginTestDatabase } from "@ts-safeql/test-utils/rule-tester";
import dedent from "dedent";
import path from "path";
import { describe } from "vitest";
import { createQueryCases } from "./query-cases";

const ruleTester = createPluginRuleTester(path.resolve(__dirname, "./ts-fixture"));

describe("postgres-js helpers with a value that is only known at runtime", () => {
  const { accept, report } = createQueryCases(
    usePluginTestDatabase({
      plugins: [{ package: "@ts-safeql/plugin-postgres-js", config: {} }],
      schema: `
        CREATE TABLE person (id INTEGER PRIMARY KEY, name TEXT NOT NULL, born DATE);
      `,
    }),
  );

  ruleTester.run("check-sql", rules["check-sql"], {
    valid: [
      accept(
        "a row",
        dedent`
          type Person = { id: number; name: string };
          const insert = (person: Person) => sql\`INSERT INTO person \${sql(person)}\`;
          const rename = (person: Person) => sql\`UPDATE person SET \${sql(person)}\`;
        `,
      ),
      accept(
        "a row with the columns to write",
        dedent`
          type Person = { id: number; name: string; nickname: string };
          const insert = (person: Person) => sql\`INSERT INTO person \${sql(person, "id", "name")}\`;
          const rename = (person: Person) =>
            sql\`UPDATE person SET \${sql(person, "name")} WHERE id = \${person.id}\`;
        `,
      ),
      accept(
        "an array of rows",
        dedent`
          type Person = { id: number; name: string };
          const insert = (people: Person[]) => sql\`INSERT INTO person \${sql(people)}\`;
          const insertTwo = (a: Person, b: Person) => sql\`INSERT INTO person \${sql([a, b])}\`;
          const insertMixed = (a: Person, b: Person & { label: string }) =>
            sql\`INSERT INTO person \${sql([a, b])}\`;
          const insertNames = (names: string[]) =>
            sql\`INSERT INTO person \${sql(names.map((name, id) => ({ id, name })))}\`;
        `,
      ),
      accept(
        "a row with optional columns",
        dedent`
          type Person = { id: number; name: string; born?: Date };
          const insert = (person: Person) => sql\`INSERT INTO person \${sql(person)}\`;
          const update = (id: number, changes: Partial<Person>) =>
            sql\`UPDATE person SET \${sql(changes)} WHERE id = \${id}\`;
        `,
      ),
      accept(
        "an instance of a class with more than its columns",
        dedent`
          class Person {
            #greeting = "Hi";
            constructor(readonly id: number, readonly name: string) {}
            greet() { return this.#greeting + this.label; }
            get label() { return this.name; }
          }
          const insert = (person: Person) => sql\`INSERT INTO person \${sql(person)}\`;
        `,
      ),
      accept(
        "a list of values",
        dedent`
          type PersonId = number & { readonly brand: "PersonId" };
          const find = (ids: number[]) =>
            sql<{ name: string }[]>\`SELECT name FROM person WHERE id IN \${sql(ids)}\`;
          const findBranded = (ids: readonly PersonId[]) =>
            sql<{ name: string }[]>\`SELECT name FROM person WHERE id IN \${sql(ids)}\`;
          const findBorn = (dates: Date[]) =>
            sql<{ name: string }[]>\`SELECT name FROM person WHERE born IN \${sql(dates)}\`;
        `,
      ),
      accept(
        "a row whose type does not have every column",
        dedent`
          const insertRecord = (row: Record<string, string>) =>
            sql\`INSERT INTO person \${sql(row)}\`;
          const insertAny = (row: any) => sql\`INSERT INTO person \${sql(row)}\`;
          const insertGeneric = <T extends { id: number }>(row: T) =>
            sql\`INSERT INTO person \${sql(row)}\`;
        `,
      ),
      accept(
        "a name of a table or column",
        dedent`
          const list = (table: string) => sql\`SELECT id FROM \${sql(table)}\`;
          const sort = (column: "id" | "name") => sql\`SELECT id FROM person ORDER BY \${sql(column)}\`;
          const sortSome = (column: string) =>
            sql\`SELECT id FROM person WHERE id IN (1, 2) ORDER BY \${sql(column)}\`;
          const pick = (columns: string[]) => sql\`SELECT \${sql(columns)} FROM person\`;
          const insert = (table: string) => sql\`INSERT INTO \${sql(table)} (id) VALUES (1)\`;
          const update = (table: string) => sql\`UPDATE \${sql(table)} SET id = 1\`;
        `,
      ),
      accept(
        "rows in VALUES and a row in SELECT, whose size or types are not known",
        dedent`
          const list = (ids: number[][]) => sql\`SELECT id FROM (VALUES \${sql(ids)}) AS x(id)\`;
          const listOne = (ids: number[]) => sql\`SELECT id FROM (VALUES \${sql(ids)}) AS x(id)\`;
          const select = (row: { a: number }) => sql\`SELECT \${sql(row)}\`;
          const selectMore = (row: { a: number }) =>
            sql\`SELECT CAST(id AS TEXT), \${sql(row)} FROM person\`;
          const update = (row: { a: number }) => sql\`UPDATE person SET id = 1 RETURNING \${sql(row)}\`;
        `,
      ),
    ],
    invalid: [
      report(
        "a row with a column that does not exist",
        dedent`
          type Person = { id: number; name: string; agee: number };
          const insert = (person: Person) => sql\`INSERT INTO person \${sql(person)}\`;
          const insertTwo = (a: Person, b: Person) => sql\`INSERT INTO person \${sql([a, b])}\`;
        `,
        { error: 'column "agee" of relation "person" does not exist', at: "${sql(person)}" },
        { error: 'column "agee" of relation "person" does not exist', at: "${sql([a, b])}" },
      ),
      report(
        "a column to write that does not exist",
        dedent`
          type Person = { id: number; nam: string };
          const update = (person: Person) => sql\`UPDATE person SET \${sql(person, "nam")}\`;
        `,
        { error: 'column "nam" of relation "person" does not exist', at: 'nam")' },
      ),
      report(
        "another error in a query with a list of values",
        dedent`
          const find = (ids: number[]) => sql\`SELECT nam FROM person WHERE id IN \${sql(ids)}\`;
        `,
        {
          error: dedent`
            column "nam" does not exist
            Hint: Perhaps you meant to reference the column "person.name".
          `,
          at: "nam FROM",
        },
      ),
      report(
        "a list of values where PostgreSQL needs an array",
        dedent`
          const find = (ids: number[]) =>
            sql\`SELECT id FROM person WHERE id = ANY(\${sql(ids)})\`;
          const findBig = (bigIds: (bigint | null)[]) =>
            sql\`SELECT id FROM person WHERE id = ANY(\${sql(bigIds)})\`;
          const findTwo = () => sql\`SELECT id FROM person WHERE id = ANY(\${sql([1, 2])})\`;
        `,
        { error: describeUnknownType("Helper<number[], []>"), at: "sql(ids)})`" },
        { error: describeUnknownType("Helper<(bigint | null)[], []>"), at: "sql(bigIds)})`" },
        { error: describeUnknownType("Helper<[number, number], []>"), at: "sql([1, 2])})`" },
      ),
      report(
        "more than one row in an UPDATE, which takes one",
        dedent`
          type Person = { id: number; name: string };
          const update = (people: Person[]) => sql\`UPDATE person SET \${sql(people)}\`;
          const updateTwo = (a: Person, b: Person) => sql\`UPDATE person SET \${sql([a, b])}\`;
        `,
        { error: describeUnknownType("Helper<Person[], []>"), at: "sql(people)}`" },
        { error: describeUnknownType("Helper<[Person, Person], []>"), at: "sql([a, b])}`" },
      ),
      report(
        "a row where PostgreSQL needs a condition",
        dedent`
          type Person = { id: number; name: string };
          const find = (person: Person) => sql\`DELETE FROM person WHERE \${sql(person)}\`;
        `,
        { error: describeUnknownType("Helper<Person, []>"), at: "sql(person)}`" },
      ),
      report(
        "one value or whole rows in a list of values",
        dedent`
          type Person = { id: number; name: string };
          const findOne = (id: number) => sql\`SELECT id FROM person WHERE id IN \${sql(id)}\`;
          const findRows = (people: Person[]) => sql\`SELECT id FROM person WHERE id IN \${sql(people)}\`;
        `,
        { error: describeUnknownType("Helper<number, []>"), at: "sql(id)}`" },
        { error: describeUnknownType("Helper<Person[], []>"), at: "sql(people)}`" },
      ),
    ],
  });
});

function describeUnknownType(type: string) {
  return dedent`
    The type "${type}" has no corresponding PostgreSQL type.
    Please add it manually using the "overrides.types" option:
    \`\`\`ts
    {
      "connections": {
        ...,
        "overrides": {
          "types": {
            "PG TYPE (e.g. 'date')": "${type}"
          }
        }
      }
    }
    \`\`\`
    Read docs - https://safeql.dev/api/#connections-overrides-types-optional
  `;
}
