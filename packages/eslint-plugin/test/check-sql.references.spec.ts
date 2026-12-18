import dedent from "dedent";
import {
  checkSqlRule,
  ruleTester,
  setupCheckSqlRuleTester,
} from "../src/rules/check-sql/check-sql.test-utils";

const { connections, withConnection } = setupCheckSqlRuleTester();

interface ReferenceCase {
  readonly name: string;
  readonly declarations: string;
  readonly valid: string;
  readonly invalid: string;
  readonly query: string;
  readonly options?: Parameters<typeof withConnection>[1];
  readonly fix: string;
}

const cases: readonly ReferenceCase[] = [
  {
    name: "a nested generic selected by an indexed access",
    declarations: "interface Box<T> { value: T }",
    valid: 'Box<Box<number>>["value"]',
    invalid: 'Box<Box<string>>["value"]',
    query: "SELECT id AS value FROM team",
    fix: "{ value: number }",
  },

  {
    name: "any in an overlapping intersection field",
    declarations: "",
    valid: "{ id: number } & { id: any }",
    invalid: "{ id: number } & { name: any }",
    query: "SELECT id FROM member",
    fix: "{ id: number }",
  },
  {
    name: "a required field in a partial row",
    declarations: "type Row = { id: number; middle_name: string | null };",
    valid: 'Partial<Row> & Pick<Row, "id">',
    invalid: 'Partial<Row> & Pick<Row, "middle_name">',
    query: "SELECT id, middle_name FROM member",
    fix: "{ id: number; middle_name?: string | null }",
    options: { nullAsOptional: true },
  },
  {
    name: "never in a union",
    declarations: "",
    valid: "{ id: number | never }",
    invalid: "{ id: never | never }",
    query: "SELECT id FROM member",
    fix: "{ id: number }",
  },

  {
    name: "an interface that repeats a field across declarations",
    declarations: "interface Row<T> { id: T } interface Row<T> { id: T; first_name: string }",
    valid: "Row<number>",
    invalid: "Row<string>",
    query: "SELECT id, first_name FROM member",
    fix: "{ id: number; first_name: string }",
  },
  {
    name: "Omit over an intersection with overlapping fields",
    declarations: "type A = { id: number; x: 1 }; type B = { id: number; first_name: string };",
    valid: 'Omit<A & B, "x">',
    invalid: 'Omit<A & B, "id">',
    query: "SELECT id, first_name FROM member",
    fix: "{ id: number; first_name: string }",
  },
  {
    name: "a resolved conditional field",
    declarations: "interface Row<T> { id: T extends 1 ? number : string }",
    valid: "Row<1>",
    invalid: "Row<2>",
    query: "SELECT id FROM member",
    fix: "{ id: number }",
  },
  {
    name: "a mapped type replacing a function",
    declarations: "type Source = { id: () => void }; type Row<T> = { [K in keyof Source]: T };",
    valid: "Row<number>",
    invalid: "Row<string>",
    query: "SELECT id FROM member",
    fix: "{ id: number }",
  },
  {
    name: "nested Pick types",
    declarations: `type Team = { name: string }; type Row = { id: number; team: Pick<Team, "name"> };`,
    valid: 'Pick<Row, "id" | "team">',
    invalid: 'Pick<Row, "id">',
    query: "SELECT id, json_build_object('name', name) AS team FROM team",
    fix: "{ id: number; team: { name: string } }",
  },
  {
    name: "two instantiations of the same generic",
    declarations: "type Box<T> = { value: T };",
    valid: "Box<Box<number>>",
    invalid: "Box<Box<string>>",
    query: "SELECT json_build_object('value', id) AS value FROM team",
    fix: "{ value: { value: number } }",
  },

  {
    name: "optional properties through Omit and Partial",
    declarations: "type Member = { id: number; middle_name: string | null };",
    valid: 'Partial<Omit<Member, "id">>',
    invalid: 'Omit<Member, "id">',
    query: "SELECT middle_name FROM member",
    fix: "{ middle_name?: string | null }",
    options: { nullAsOptional: true },
  },
  {
    name: "a generic row alias",
    declarations: "type Row<Value> = { id: Value };",
    valid: "Row<number>",
    invalid: "Row<string>",
    query: "SELECT id FROM member",
    fix: "{ id: number }",
  },
  {
    name: "a schema's inferred type",
    declarations: dedent`
      namespace z {
        export type infer<Schema extends { output: unknown }> = Schema["output"];
      }
      declare const schema: { output: { id: number } };
      declare const other: { output: { name: string } };
    `,
    valid: "z.infer<typeof schema>",
    invalid: "z.infer<typeof other>",
    query: "SELECT id FROM member",
    fix: "{ id: number }",
  },
  {
    name: "an interface from an installed package",
    declarations: 'import type { LineAndCharacter } from "typescript";',
    valid: "LineAndCharacter",
    invalid: 'Pick<LineAndCharacter, "line">',
    query: "SELECT id AS line, id AS character FROM member",
    fix: "{ line: number; character: number }",
  },
  {
    name: "a class from node_modules through an override",
    declarations: dedent`
      import postgres from "postgres";
      type Row<Value> = { id: Value };
    `,
    valid: "Row<postgres.PostgresError>",
    invalid: "Row<Date>",
    query: "SELECT id FROM member",
    fix: "{ id: PostgresError }",
    options: { overrides: { types: { int4: "PostgresError" } } },
  },
  {
    name: "an ordinary field beside an index signature",
    declarations: "type Row<Value> = { id: Value; data: { [key: string]: number } };",
    valid: "Row<number>",
    invalid: "Row<string>",
    query: "SELECT jsonb_col AS data, 1 AS id FROM test_jsonb",
    fix: "{ data: any; id: number }",
  },
  {
    name: "an inline function beside an ordinary field",
    declarations: "",
    valid: "{ id: number; data: () => string }",
    invalid: "{ id: string; data: () => string }",
    query: "SELECT jsonb_col AS data, 1 AS id FROM test_jsonb",
    fix: "{ data: any; id: number }",
  },
  {
    name: "a method beside an ordinary field",
    declarations: "",
    valid: "{ id: number; data(): string }",
    invalid: "{ id: string; data(): string }",
    query: "SELECT jsonb_col AS data, 1 AS id FROM test_jsonb",
    fix: "{ data: any; id: number }",
  },
  {
    name: "a conditional type beside an ordinary field",
    declarations: "type Row<Value> = { id: Value; data: Value extends number ? string : boolean };",
    valid: "Row<number>",
    invalid: "Row<string>",
    query: "SELECT jsonb_col AS data, 1 AS id FROM test_jsonb",
    fix: "{ data: any; id: number }",
  },
  {
    name: "an intersection in a JSON field",
    declarations: "type Row<Value> = { data: { a: number } & { b: string }; id: Value };",
    valid: "Row<number>",
    invalid: "Row<string>",
    query: "SELECT jsonb_col AS data, 1 AS id FROM test_jsonb",
    fix: "{ data: any; id: number }",
  },
  {
    name: "a class with private state",
    declarations: `class Member<Value> { constructor(public id: Value, private state: string) {} }`,
    valid: "Member<number>",
    invalid: "Member<string>",
    query: "SELECT id FROM member",
    fix: "{ id: number }",
  },
  {
    name: "a recursive interface beside an ordinary field",
    declarations: "interface Tree<Value> { id: Value; data: Tree<Value>[] }",
    valid: "Tree<number>",
    invalid: "Tree<string>",
    query: "SELECT jsonb_col AS data, 1 AS id FROM test_jsonb",
    fix: "{ data: any; id: number }",
  },
  {
    name: "both boolean literals in a nullable union",
    declarations: "",
    valid: "{ colname: true | null | false }",
    invalid: "{ colname: true | null }",
    query: "SELECT colname FROM test_nullable_boolean",
    fix: "{ colname: boolean | null }",
  },
  {
    name: "an intersection that narrows a field to its literals",
    declarations: "type Member<Value> = { id: Value; role: string };",
    valid: `Member<number> & { role: "owner" | "admin" | "editor" | "contributor" | "viewer" | "guest" }`,
    invalid: 'Member<number> & { role: "owner" | "admin" }',
    query: "SELECT id, role FROM member",
    fix: "{ id: number; role: 'owner' | 'admin' | 'editor' | 'contributor' | 'viewer' | 'guest' }",
  },
  {
    name: "an intersection that narrows an unknown field",
    declarations: "type Row = { id: number; data: unknown };",
    valid: "Row & { data: { a: number } }",
    invalid: "Row & { data: { a: number }; extra: string }",
    query: "SELECT id, jsonb_col AS data FROM test_jsonb",
    fix: "{ id: number; data: any }",
  },
  {
    name: "an intersection of an optional value and a plain one",
    declarations: "type Found = { id: number | undefined };",
    valid: "Found & { id: number }",
    invalid: "Found & { id: number | undefined }",
    query: "SELECT id FROM member",
    fix: "{ id: number }",
  },
  {
    name: "a generic override with the fields in another order",
    declarations: "",
    valid: "{ id: number; data: Record<string, unknown> }",
    invalid: "{ id: string; data: Record<string, unknown> }",
    query: "SELECT jsonb_col AS data, id FROM test_jsonb",
    options: { overrides: { types: { jsonb: "Record<string, unknown>" } } },
    fix: "{ data: Record<string, unknown>; id: number }",
  },
  {
    name: "a JSON field that no value can fill",
    declarations: 'type A = { kind: "a" }; type B = { kind: "b" };',
    valid: "{ data: any }",
    invalid: "{ data: A & B }",
    query: "SELECT jsonb_col AS data FROM test_jsonb",
    fix: "{ data: any }",
  },
  {
    name: "a generic class override inside an intersection",
    declarations: "declare class Secret<T> { private marker: string; value: T }",
    valid: "{ data: Secret<string> } & { id: number }",
    invalid: "{ data: Secret<number> } & { id: number }",
    query: "SELECT jsonb_col AS data, id FROM test_jsonb",
    options: { overrides: { types: { jsonb: "Secret<string>" } } },
    fix: "{ data: Secret<string>; id: number }",
  },
  {
    name: "an Array override with the fields in another order",
    declarations: "",
    valid: "{ id: number; data: Array<number> }",
    invalid: "{ id: number; data: Array<string> }",
    query: "SELECT jsonb_col AS data, id FROM test_jsonb",
    options: { overrides: { types: { jsonb: "Array<number>" } } },
    fix: "{ data: Array<number>; id: number }",
  },
  {
    name: "an optional field mapped from never",
    declarations: "type Mapped<T> = { [K in keyof T]?: number | null };",
    valid: "Mapped<{ id: never }>",
    invalid: "Mapped<{ id: never; name: never }>",
    query: "SELECT NULLIF(id, 1) AS id FROM member",
    options: { nullAsOptional: true },
    fix: "{ id?: number | null }",
  },
  {
    name: "a field that a union of intersections rules out",
    declarations: 'type Named = { kind: "named"; name: string }; type Plain = { kind: "plain" };',
    valid: '{ id: number; kind: "plain" } & (Named | Plain)',
    invalid: '{ id: number; kind: "named" } & (Named | Plain)',
    query: "SELECT id, 'plain' AS kind FROM member",
    fix: "{ id: number; kind: 'plain' }",
  },
  {
    name: "an alias of a template literal override",
    declarations: "type UserName = `user_${string}`; type TeamName = `team_${string}`;",
    valid: "{ first_name: UserName }",
    invalid: "{ first_name: TeamName }",
    query: "SELECT first_name FROM member",
    options: { overrides: { types: { text: "`user_${string}`" } } },
    fix: "{ first_name: `user_${string}` }",
  },
  {
    name: "an alias of a generic override",
    declarations: "type Meta = Record<string, unknown>; type Tags = Record<string, string>;",
    valid: "{ data: Meta }",
    invalid: "{ data: Tags }",
    query: "SELECT jsonb_col AS data FROM test_jsonb",
    options: { overrides: { types: { jsonb: "Record<string, unknown>" } } },
    fix: "{ data: Record<string, unknown> }",
  },
];

for (const fixture of cases) {
  const options = withConnection(connections.withTag, fixture.options);

  const buildCode = (annotation: string) => {
    return dedent`
      ${fixture.declarations}
      sql<${annotation}>\`${fixture.query}\`;
    `;
  };

  ruleTester.run(fixture.name, checkSqlRule, {
    valid: [
      { name: "should accept the matching annotation", options, code: buildCode(fixture.valid) },
    ],
    invalid: [
      {
        name: "should report the mismatched annotation",
        options,
        code: buildCode(fixture.invalid),
        output: buildCode(fixture.fix),
        errors: [{ messageId: "incorrectTypeAnnotations" }],
      },
    ],
  });
}
