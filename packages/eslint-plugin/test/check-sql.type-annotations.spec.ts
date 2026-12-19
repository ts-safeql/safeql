import dedent from "dedent";
import {
  checkSqlRule,
  ruleTester,
  setupCheckSqlRuleTester,
} from "../src/rules/check-sql/check-sql.test-utils";
import { describe } from "vitest";

const { connections, withConnection } = setupCheckSqlRuleTester();

describe("check-sql", () => {
  ruleTester.run("incorrect type annotation", checkSqlRule, {
    valid: [],
    invalid: [
      {
        name: "shows only the columns that differ",
        options: withConnection(connections.withTag),
        code: "sql<{ id: number; middle_name: string; last_name: string }>`select id, middle_name, last_name, created_at from member`",
        output:
          "sql<{ id: number; middle_name: string | null; last_name: string; created_at: Date }>`select id, middle_name, last_name, created_at from member`",
        errors: [
          {
            messageId: "incorrectTypeAnnotations",
            data: {
              diff: dedent`
                Type annotation doesn't match the query (- annotation, + query):

                  {
                    ...2 matching columns
                -   middle_name: string;
                +   middle_name: string | null;
                +   created_at: Date;
                  }
              `,
            },
          },
        ],
      },
    ],
  });

  ruleTester.run("local classes", checkSqlRule, {
    valid: [
      {
        name: "using class with constructor assignments",
        options: withConnection(connections.withTag),
        code: `
          class Member {
            id: number;
            first_name: string;
            last_name: string;
            created_at: Date;

            constructor(
              id: number,
              first_name: string,
              last_name: string,
              created_at: Date,
            ) {
              this.id = id;
              this.first_name = first_name;
              this.last_name = last_name;
              this.created_at = created_at;
            }
          }
          
          sql<Member>\`SELECT id, first_name, last_name, created_at FROM member\`;
        `,
      },
      {
        name: "using class with parameter properties",
        options: withConnection(connections.withTag),
        code: `
          class Member {
            constructor(
              private id: number,
              private first_name: string,
              private last_name: string,
              private created_at: Date,
            ) {}
          }
          
          sql<Member>\`SELECT id, first_name, last_name, created_at FROM member\`;
        `,
      },
      {
        name: "using class with definite assignment fields",
        options: withConnection(connections.withTag),
        code: `
          class Member {
            id!: number;
            first_name!: string;
            last_name!: string;
            created_at!: Date;
          }
          
          sql<Member>\`SELECT id, first_name, last_name, created_at FROM member\`;
        `,
      },
      {
        name: "using class with inheritance",
        options: withConnection(connections.withTag),
        code: `
          class Entity {
            id!: number;
            created_at!: Date;
          }
            
          class Member extends Entity {
            first_name!: string;
            last_name!: string;
          }
          
          sql<Member>\`SELECT id, first_name, last_name, created_at FROM member\`;
        `,
      },
    ],
    invalid: [
      {
        name: "local class with incorrect properties",
        options: withConnection(connections.withTag),
        code: `
          class Entity {
            id!: number;
            created_at!: Date;
          }
            
          class Member extends Entity {
            first_name!: string;
            last_name!: string;
          }
          
          sql<Member>\`SELECT id, first_name, last_name FROM member\`;
        `,
        output: `
          class Entity {
            id!: number;
            created_at!: Date;
          }
            
          class Member extends Entity {
            first_name!: string;
            last_name!: string;
          }
          
          sql<{ id: number; first_name: string; last_name: string }>\`SELECT id, first_name, last_name FROM member\`;
        `,
        errors: [
          {
            messageId: "incorrectTypeAnnotations",
            data: {
              diff: dedent`
                Type annotation doesn't match the query (- annotation, + query):

                  {
                    ...3 matching columns
                -   created_at: Date;
                  }
              `,
            },
          },
        ],
      },
    ],
  });

  ruleTester.run("namespace import", checkSqlRule, {
    valid: [
      {
        name: "select statement with type imported from inline namespace",
        options: withConnection(connections.base),
        code: `
          namespace Member {
            export interface Name {
              firstName: string;
              lastName: string;
            }
          }

          function run() {
            const result = conn.query<Member.Name>(sql\`
              select first_name as "firstName", last_name as "lastName" from member
            \`);
          }
        `,
      },
    ],
    invalid: [
      {
        name: "incorrect type annotation with namespace type",
        options: withConnection(connections.base),
        code: `
          namespace Member {
            export interface Name {
              firstName: string;
              lastName: string;
            }
          }

          function run() {
            const result = conn.query<Member.Name>(sql\`
              select first_name, last_name from member
            \`);
          }
        `,
        output: `
          namespace Member {
            export interface Name {
              firstName: string;
              lastName: string;
            }
          }

          function run() {
            const result = conn.query<{ first_name: string; last_name: string }>(sql\`
              select first_name, last_name from member
            \`);
          }
        `,
        errors: [{ messageId: "incorrectTypeAnnotations" }],
      },
    ],
  });
});
