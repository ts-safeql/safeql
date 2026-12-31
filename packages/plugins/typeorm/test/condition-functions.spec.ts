import { rules } from "@ts-safeql/eslint-plugin";
import { createPluginRuleTester, usePluginTestDatabase } from "@ts-safeql/test-utils/rule-tester";
import dedent from "dedent";
import path from "path";
import { describe } from "vitest";

const ruleTester = createPluginRuleTester(path.resolve(__dirname, "./ts-fixture"));

const typeormPlugin = {
  package: path.resolve(__dirname, "../src/index.ts"),
  config: { dataSource: "test/ts-fixture/data-source.ts" },
};

const membersPlugin = {
  ...typeormPlugin,
  config: { dataSource: "test/ts-fixture/members-data-source.ts" },
};

const missingPlugin = {
  ...typeormPlugin,
  config: { dataSource: "test/ts-fixture/missing-data-source.ts" },
};

const schema = dedent`
  CREATE TABLE teams (id SERIAL PRIMARY KEY, name TEXT NOT NULL);

  CREATE TABLE members (
    id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
    first_name TEXT NOT NULL,
    nickname TEXT,
    visits INTEGER NOT NULL DEFAULT 0,
    joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    initial TEXT GENERATED ALWAYS AS (left(first_name, 1)) STORED,
    team_id INTEGER NOT NULL REFERENCES teams (id)
  );
`;

const toSource = (code: string) => dedent`
  import { Brackets, NotBrackets, type DeleteQueryBuilder, type Repository, type SelectQueryBuilder } from "typeorm";
  import { aliasOf, isOlder } from "./conditions";
  import { Member } from "./entity/member";
  import { Place } from "./entity/place";
  import { Team } from "./entity/team";

  declare const members: Repository<Member>;
  declare const name: string;
  declare const names: string[];
  declare const isNamed: boolean;
  declare const query: SelectQueryBuilder<Member>;

  ${code}
`;

describe("condition functions", () => {
  const withConnection = usePluginTestDatabase({ plugins: [typeormPlugin], schema });
  const withMembers = usePluginTestDatabase({ plugins: [membersPlugin], schema });
  const withoutDataSource = usePluginTestDatabase({ plugins: [missingPlugin], schema });

  ruleTester.run("check-sql", rules["check-sql"], {
    valid: [
      {
        name: "should accept a function that sets its own values",
        options: withConnection(),
        code: toSource(dedent`
          const toValues = (names: string[]) => ({ names, least: names.length });

          const inTeams = (names: string[]) => (qb: SelectQueryBuilder<Member>) => {
            qb.setParameters(toValues(names)).setParameter("most", 10);
            return \`EXISTS (
              SELECT 1 FROM teams t
              WHERE t.id = \${qb.alias}.team_id AND t.name = ANY(:names)
            ) AND \${qb.alias}.visits BETWEEN :least AND :most\`;
          };

          members.createQueryBuilder("m").where("m.id > :id", { id: 1 }).andWhere(inTeams(names)).getMany();
          members.createQueryBuilder("other").where(inTeams(names)).getMany();
          members.createQueryBuilder("m").where((qb) => {
            const added = qb.setParameter("least", 1);
            return "m.visits > :least";
          }).getMany();
        `),
      },
      {
        name: "should accept a subquery",
        options: withConnection(),
        code: toSource(dedent`
          members.createQueryBuilder("m").where((qb) => {
            const teams = qb.subQuery().select("t.id").from(Team, "t").where("t.name = :name").getQuery();
            return "m.team_id IN " + teams;
          }).setParameter("name", name).getMany();
        `),
      },
      {
        name: "should leave a function whose SQL is only known when the code runs",
        options: withConnection(),
        code: toSource(dedent`
          members.createQueryBuilder("m").where(() => \`m.age = \${name}\`).getMany();
          members.createQueryBuilder("m").where((qb) => {
            if (isNamed) {
              qb.setParameter("age", 1);
            }
            return "m.age = :age";
          }).getMany();
          members.createQueryBuilder("m").where((qb) => {
            qb.setParameters(JSON.parse(name));
            return "m.age = :age";
          }).getMany();
          let condition = () => "m.age = 1";
          condition = () => "m.visits = 1";
          members.createQueryBuilder("m").where(condition).getMany();
          class Members {
            private condition = () => "m.age = 1";

            list() {
              this.condition = () => "m.visits = 1";
              return members.createQueryBuilder("m").where(this.condition).getMany();
            }
          }
          function list(condition: () => string) {
            return members.createQueryBuilder("m").where(condition).getMany();
          }
        `),
      },
      {
        name: "should leave a subquery on an entity that the data source doesn't list",
        options: withMembers(),
        code: toSource(dedent`
          members.createQueryBuilder("m").where((qb) => {
            return "m.id IN " + qb.subQuery().select("p.id").from(Place, "p").getQuery();
          }).getMany();
        `),
      },
      {
        name: "should accept a function that is added to a query from elsewhere",
        options: withConnection(),
        code: toSource(dedent`
          const isNewer = (id: number) => (qb: SelectQueryBuilder<Member>) => {
            qb.setParameters({ id });
            return \`\${qb.alias}.id > :id AND \${qb.alias}.firstName IS NOT NULL\`;
          };

          query.andWhere(isNewer(1));
          if (isNamed) query.where(isNewer(1)).orWhere(isNewer(2));
        `),
      },
      {
        name: "should leave a function that needs the rest of the query",
        options: withConnection(),
        code: toSource(dedent`
          query.andWhere((qb) => \`\${qb.alias}.team_id = team.id AND team.age = 1\`);
          query.andWhere((qb) => \`EXISTS (SELECT 1 FROM teams other WHERE other.id = teams.id)\`);
          query.andWhere(() => "name = 'a'");
          query.andWhere((qb) => \`\${qb.alias}.visits > :least\`);
          query.andWhere((qb) => \`\${qb.alias}.visits IN (:...visits)\`);
          function filter<T extends object>(query: SelectQueryBuilder<T>) {
            query.andWhere((qb) => \`\${qb.alias}.age = 1\`);
          }
          query.andWhere(new Brackets((qb) => qb.where(() => "m.age = 1")));
        `),
      },
      {
        name: "should leave a function in a package without a data source",
        options: withoutDataSource(),
        code: toSource('query.andWhere(isOlder(18)).andWhere("member.age > 18");'),
      },
      {
        name: "should accept conditions in brackets",
        options: withConnection(),
        code: toSource(dedent`
          members.createQueryBuilder("m")
            .where("m.id = 1")
            .andWhere(new Brackets((qb) => {
              qb.where("m.firstName = :name", { name }).orWhere("m.nickname = :name", { name });
            }))
            .andWhere(new NotBrackets((qb) => qb.where({ visits: 1 })))
            .getMany();
          members.createQueryBuilder("m").where(new Brackets((qb) => {
            qb.where("m.age = 1");
            const reset = qb.where("m.id = 1");
          })).getMany();
          members.createQueryBuilder("m").where(new Brackets((qb) => {
            return qb.where("m.id = 1");
            qb.orWhere("m.age = 1");
          })).getMany();
        `),
      },
      {
        name: "should leave brackets that depend on what happens when the code runs",
        options: withConnection(),
        code: toSource(dedent`
          members.createQueryBuilder("m").where("m.age = 1").andWhere(new Brackets((qb) => {
            names.forEach((name) => qb.orWhere("m.firstName = :name", { name }));
          })).getMany();
          members.createQueryBuilder("m").where("m.age = 1").andWhere(new Brackets((qb) => {
            qb.where("m.id = 1");
            if (isNamed) qb.orWhere("m.id = 2");
          })).getMany();
          members.createQueryBuilder("m").where("m.age = 1").andWhere(new Brackets((qb) => {
            const added = names.map((name) => qb.orWhere("m.firstName = :name", { name }));
          })).getMany();
        `),
      },
      {
        name: "should accept SQL from a helper",
        options: withConnection(),
        code: toSource(dedent`
          const isIn = (column: string, values = ":ids") => \`\${column} = ANY(\${values}::int[])\`;
          const inTeams = (id: string, teamIds: number[]) => (qb: SelectQueryBuilder<Member>) => {
            qb.setParameters({ ids: teamIds });
            return \`EXISTS (SELECT 1 FROM teams t WHERE \${isIn("t.id")} AND t.id = \${qb.alias}.\${id})\`;
          };

          const nth = (index: number) => \`\${index + 1}\`;

          const isInTeams = (isAged: boolean) => (qb: SelectQueryBuilder<Member>) => {
            const teams = qb.subQuery().select("t.id").from(Team, "t").where(isAged ? "t.age = 1" : "t.id = 1").getQuery();
            return \`\${qb.alias}.team_id IN \${teams}\`;
          };
          query.andWhere(inTeams("team_id", [1]));
          query.andWhere((qb) => {
            const isOwn = \`t.id = \${qb.alias}.team_id\`;
            return "EXISTS " + qb.subQuery().select("1").from(Team, "t").where(isOwn).getQuery();
          });
          members.createQueryBuilder("m").where((qb) => {
            const isOwnTeam = (alias: string) => () => \`t.id = \${alias}.team_id\`;
            return "EXISTS " + qb.subQuery().select("1").from(Team, "t").where(isOwnTeam(qb.alias)).getQuery();
          }).getMany();
          query.andWhere(isInTeams(false));
          members.createQueryBuilder("m").orderBy(nth(1)).getMany();
          members.createQueryBuilder("m").where(isIn("m.id"), { ids: [1] }).getMany();
        `),
      },
      {
        name: "should not mix up conditions with the same name in two files",
        options: withConnection(),
        code: toSource(
          'members.createQueryBuilder(aliasOf()).where(isNamed ? "b.visits > 0" : "a.visits > 0").getMany();',
        ),
      },
      {
        name: "should leave a helper whose SQL is only known when the code runs",
        options: withConnection(),
        code: toSource(dedent`
          const isAged = (column: string) => \`m.age = 1 AND \${column} = 1\`;
          const repeat = (sql: string): string => \`m.age = 1 AND \${repeat(sql)}\`;
          const isTrimmed = (column: string) => {
            column = column.trim();
            return \`m.\${column} = 1\`;
          };
          const isAgedIn = (_name: string, alias: string) => \`\${alias}.age = 1\`;
          const isInAny = (...tables: string[]) => \`EXISTS (SELECT 1 FROM \${tables} WHERE t.id = 1)\`;
          members.createQueryBuilder("m").where(isTrimmed("age")).getMany();
          members.createQueryBuilder("m").where(isInAny("teams other", "teams t")).getMany();
          members.createQueryBuilder("m").where(isAgedIn(...(["m"] as const), "other")).getMany();
          members.createQueryBuilder("m").where(isAged(name)).getMany();
          members.createQueryBuilder("m").where(repeat("1 = 1")).getMany();
          const own: string = \`m.age = 1 AND \${own}\`;
          members.createQueryBuilder("m").where(own).getMany();
        `),
      },
    ],
    invalid: [
      {
        name: "should report a wrong column in a function, wherever it is written",
        options: withConnection(),
        code: toSource(dedent`
          members.createQueryBuilder("m").where((qb) => {
            qb.setParameter("age", 18);
            return "m.age = :age";
          }).getMany();

          const isAdult = (qb: SelectQueryBuilder<Member>) => \`\${qb.alias}.age > 18\`;
          members.createQueryBuilder("m").where(isAdult).getMany();

          const isGrown = (age: number): ((qb: SelectQueryBuilder<Member>) => string) => (qb) => {
            const values = { age };
            qb.setParameters(values);
            return \`\${qb.alias}.age > :age\`;
          };
          members.createQueryBuilder("m").where("m.id = 1").orWhere(isGrown(18)).getMany();

          function isYounger(age: number) {
            return function (qb: DeleteQueryBuilder<Member>) {
              qb.setParameter("age", age);
              return "age < :age";
            };
          }
          members.createQueryBuilder().delete().where(isYounger(18)).execute();

          class Members {
            list() {
              return members.createQueryBuilder("m").where(this.hasAge(18)).getMany();
            }

            private readonly isOld = () => "m.age > 80";

            listOld() {
              return members.createQueryBuilder("m").where(this.isOld).getMany();
            }

            private hasAge(age: number) {
              return (qb: SelectQueryBuilder<Member>) => {
                qb.setParameters({ age });
                return "m.age = :age";
              };
            }
          }
        `),
        errors: Array.from({ length: 6 }, () => ({ messageId: "invalidQuery" as const })),
      },
      {
        name: "should report a wrong column in a function that is imported or in an object",
        options: withConnection(),
        code: toSource(dedent`
          members.createQueryBuilder("m").where(isOlder(18)).getMany();

          const conditions = {
            isOlder,
            isAdult: (qb: SelectQueryBuilder<Member>) => \`\${qb.alias}.age > 18\`,
          };
          members.createQueryBuilder("m").where(conditions.isOlder(18)).getMany();
          members.createQueryBuilder("m").where(conditions.isAdult).getMany();
        `),
        errors: Array.from({ length: 3 }, () => ({ messageId: "invalidQuery" as const })),
      },
      {
        name: "should report an error in brackets at the condition that has it",
        options: withConnection(),
        code: toSource(dedent`
          members.createQueryBuilder("m").where(new Brackets((qb) => {
            qb.where("m.id = 1");
            qb.orWhere("m.visits = 'one'");
          })).getMany();

          const isNew = new Brackets((qb) => qb.where("m.age = 1"));
          members.createQueryBuilder("m").where(isNew).getMany();

          members.createQueryBuilder("m").where(new NotBrackets((qb) => {
            return qb.where(new Brackets((inner) => inner.where("m.visits = 'two'")));
          })).getMany();
        `),
        errors: [
          { messageId: "invalidQuery", line: 15 },
          { messageId: "invalidQuery", line: 19 },
          { messageId: "invalidQuery", line: 22 },
        ],
      },
      {
        name: "should report an error in brackets from a helper where they are added",
        options: withConnection(),
        code: toSource(dedent`
          const byName = (name: string) => new Brackets((qb) => {
            qb.where("m.nmae = :name", { name });
          });
          members
            .createQueryBuilder("m")
            .where(byName(name))
            .andWhere(new Brackets((qb) => qb.where("m.id = 1").orWhere(byName(name))))
            .getMany();

          const conditions = { isNamed: byName(name), byName };
          members.createQueryBuilder("m").where(conditions.isNamed).getMany();
          members.createQueryBuilder("m").where(conditions.byName(name)).getMany();

          const byAnyName = () => new Brackets((qb) => qb.where("m.id = 1").orWhere(byName(name)));
          members.createQueryBuilder("m").where(byAnyName()).getMany();

          class Members {
            private readonly isAged = new Brackets((qb) => qb.where("m.age = 1"));

            list(isReversed: boolean) {
              return members.createQueryBuilder("m").where(this.isAged).andWhere(this.inAnyOrder(isReversed)).getMany();
            }

            private inAnyOrder(isReversed: boolean) {
              return isReversed ? new NotBrackets((qb) => qb.where("m.id = 1")) : byName(name);
            }
          }
        `),
        errors: [
          { messageId: "invalidQuery", line: 18, column: 8, endLine: 18, endColumn: 20 },
          { messageId: "invalidQuery", line: 23, column: 39, endLine: 23, endColumn: 57 },
          { messageId: "invalidQuery", line: 24, column: 39, endLine: 24, endColumn: 62 },
          { messageId: "invalidQuery", line: 27, column: 39, endLine: 27, endColumn: 50 },
          { messageId: "invalidQuery", line: 33 },
        ],
      },
      {
        name: "should report a wrong column in brackets with a constant",
        options: withConnection(),
        code: toSource(dedent`
          members.createQueryBuilder("m").where(new Brackets((qb) => {
            const column = "m.age";
            qb.where(\`\${column} = 1\`);
          })).getMany();
          members.createQueryBuilder("m").where(new Brackets((qb) => {
            const isOwn = (column: string) => \`\${qb.alias}.\${column} = 1\`;
            const added = qb.where("m.id = 1").orWhere("m.age = 1");
          })).getMany();
        `),
        errors: [
          { messageId: "invalidQuery", line: 15 },
          { messageId: "invalidQuery", line: 19 },
        ],
      },
      {
        name: "should report a wrong column in a subquery",
        options: withConnection(),
        code: toSource(dedent`
          members.createQueryBuilder("m").where((qb) => {
            return \`m.team_id IN \${qb.subQuery().select("t.id").from(Team, "t").where("t.age = 1").getQuery()}\`;
          }).getMany();
          members.createQueryBuilder("m").where((qb) => {
            const teams = \`(\${qb.subQuery().select("t.id").from(Team, "t").where("t.age = 1").getQuery()})\`;
            return "m.team_id IN " + teams;
          }).getMany();
        `),
        errors: [
          { messageId: "invalidQuery", line: 14 },
          { messageId: "invalidQuery", line: 17 },
        ],
      },
      {
        name: "should report a function that is added to a query from elsewhere",
        options: withConnection(),
        code: toSource(dedent`
          const isAdult = (qb: SelectQueryBuilder<Member>) => \`\${qb.alias}.age > 18\`;
          query.where(isAdult);
          query.andWhere((qb) => \`\${qb.alias}.age > '18'::int\`);
          query.andWhere((qb) => \`\${qb.alias}.age > :age\`, { age: 18 });
          query.innerJoin("member.team", "team").andWhere(isAdult).getMany();
          query.orWhere(() => "EXISTS (SELECT 1 FROM team)");
          const started = members.createQueryBuilder("m").where(isAdult);
        `),
        errors: [
          { messageId: "invalidQuery", line: 14 },
          { messageId: "invalidQuery", line: 15 },
          { messageId: "invalidQuery", line: 16 },
          { messageId: "invalidQuery", line: 17 },
          { messageId: "invalidQuery", line: 18 },
          { messageId: "invalidQuery", line: 19 },
        ],
      },
      {
        name: "should report an error in a condition function at that condition",
        options: withConnection(),
        code: toSource(dedent`
          members
            .createQueryBuilder("m")
            .where("m.firstName = :name", { name })
            .andWhere((qb) => qb.alias + ".visits = 'one'")
            .getMany();

          const isInTeam = (qb: SelectQueryBuilder<Member>) => {
            return "m.team_id IN " + qb.subQuery().select("t.id").from(Team, "t").where("t.id = 'two'").getQuery();
          };
          members.createQueryBuilder("m").where(isInTeam).getMany();

          query.andWhere((qb) => qb.alias + ".visits = 'three'");
        `),
        errors: [
          { messageId: "invalidQuery", line: 16, column: 11, endLine: 16, endColumn: 47 },
          { messageId: "invalidQuery", line: 22, column: 39, endLine: 22, endColumn: 47 },
          { messageId: "invalidQuery", line: 24, column: 16, endLine: 24, endColumn: 54 },
        ],
      },
      {
        name: "should report a wrong column in SQL from a helper",
        options: withConnection(),
        code: toSource(dedent`
          const isAdult = (alias: string) => \`\${alias}.age > 18\`;
          const isAdultIn = (alias: string) => {
            const column = \`\${alias}.age\`;
            return () => \`\${column} > 18\`;
          };

          const isOver = (alias: string, age = 18) => \`\${alias}.age > \${age}\`;
          const isSet = (alias = "m") => (column: string) => \`\${alias}.\${column} IS NOT NULL\`;
          const isOne = (alias: string, column = \`\${alias}.age\`) => \`\${column} = 1\`;
          const isAny = (column: string, ...ids: number[]) => (qb: SelectQueryBuilder<Member>) => {
            qb.setParameters({ ids });
            return \`\${column} = ANY(:ids)\`;
          };
          const isInSelected = (column: string) => (qb: SelectQueryBuilder<Member>) => {
            return "m.id IN " + qb.subQuery().select([column]).from(Team, "t").getQuery();
          };
          const isInTeams = (column: string) => (qb: SelectQueryBuilder<Member>) => {
            return "m.team_id IN " + qb.subQuery().select("t.id").from(Team, "t").where(\`\${column} = 1\`).getQuery();
          };
          const isOwnTeam = (alias: string) => () => \`t.id = \${alias}.team_id AND t.age = 1\`;

          query.andWhere((qb) => isAdult(qb.alias));
          members.createQueryBuilder("m").where(isOver("m", 21)).getMany();
          members.createQueryBuilder("m").where(isSet()("age")).getMany();
          members.createQueryBuilder("m").leftJoin("m.team", "t", isAdult("t")).getMany();
          members.createQueryBuilder("m").where(isAdult("m")).getMany();
          members.createQueryBuilder("m").where(\`m.id = 1 AND \${isAdult("m")}\`).getMany();
          members.createQueryBuilder("m").where(isAdultIn("m")).getMany();
          members.createQueryBuilder("m").where(isOne("m")).getMany();
          members.createQueryBuilder("m").where(isOne("m", undefined)).getMany();
          members.createQueryBuilder("m").where(isAny("m.age", ...[1, 2])).getMany();
          members.createQueryBuilder("m").where(isInSelected("age")).getMany();
          members.createQueryBuilder("m").where(isInTeams("t.age")).getMany();
          members.createQueryBuilder("m").where((qb) => {
            return "EXISTS " + qb.subQuery().select("1").from(Team, "t").where(isOwnTeam(qb.alias)).getQuery();
          }).getMany();
        `),
        errors: Array.from({ length: 13 }, () => ({ messageId: "invalidQuery" as const })),
      },
      {
        name: "should report either side of a choice in a function",
        options: withConnection(),
        code: toSource(dedent`
          const isAdult = (isReversed: boolean) => (qb: SelectQueryBuilder<Member>) => {
            const exists = \`EXISTS (SELECT 1 FROM teams t WHERE t.id = \${qb.alias}.team_id AND t.age > 18)\`;
            return isReversed ? \`NOT \${exists}\` : exists;
          };
          const isInTeams = (isAged: boolean) => (qb: SelectQueryBuilder<Member>) => {
            const teams = qb.subQuery().select("t.id").from(Team, "t").where(isAged ? "t.age = 1" : "t.id = 1").getQuery();
            return \`\${qb.alias}.team_id IN \${teams}\`;
          };
          query.andWhere(isAdult(isNamed));
          query.andWhere(isInTeams(true));
          query.andWhere(isNamed ? isAdult(true) : isAdult(false));
          query.andWhere((qb) => (isNamed ? "team.id = 1" : \`\${qb.alias}.age > 18\`));
        `),
        errors: Array.from({ length: 4 }, () => ({ messageId: "invalidQuery" as const })),
      },
      {
        name: "should report a function in a whole query once",
        options: withConnection(),
        code: toSource(dedent`
          members.createQueryBuilder("m").where((qb) => \`\${qb.alias}.age > 18\`).orderBy("m.id").getMany();
        `),
        errors: [{ messageId: "invalidQuery" }],
      },
    ],
  });
});
