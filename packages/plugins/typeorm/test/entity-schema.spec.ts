import { PluginTestDriver } from "@ts-safeql/plugin-utils/testing";
import dedent from "dedent";
import fs from "fs";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import plugin from "../src/index";

const TEAM = dedent`
  import { EntitySchema } from "typeorm";

  export type Team = { id: number };

  export const TeamSchema = new EntitySchema<Team>({
    name: "Team",
    tableName: "teams",
    columns: { id: { type: "int", primary: true } },
  });
`;

const MEMBER = dedent`
  import { EntitySchema } from "typeorm";
  import type { Team } from "./team";

  export interface Member {
    id: number;
    fullName: string;
    team: Team;
  }

  export const MemberSchema = new EntitySchema<Member>({
    name: "Member",
    tableName: "members",
    columns: {
      id: { type: "int", primary: true },
      fullName: { type: "text", name: "full_name" },
    },
    relations: { team: { type: "many-to-one", target: "Team", joinColumn: { name: "team_id" } } },
  });
`;

const DATA_SOURCE = dedent`
  import { DataSource } from "typeorm";
  import { MemberSchema } from "./member";
  import { TeamSchema } from "./team";

  export const dataSource = new DataSource({ type: "postgres", entities: [MemberSchema, TeamSchema] });
`;

const EMPTY_DATA_SOURCE = dedent`
  import { DataSource } from "typeorm";
  import { env } from "./env";

  export const dataSource = new DataSource({ type: "postgres", url: env.URL, entities: [] });
`;

const STRICT_ENV = dedent`
  export const env = new Proxy({ URL: "postgres://localhost" }, {
    get(target, name) {
      if (name in target) {
        return Reflect.get(target, name);
      }

      throw new ReferenceError("Env var not found: " + String(name));
    },
  });
`;

const CLUB = dedent`
  import { EntitySchema } from "typeorm";
  import { TeamSchema, type Team } from "./team";

  export const ClubSchema = new EntitySchema<Team>({
    ...TeamSchema.options,
    name: "Club",
    tableName: "clubs",
  });
`;

const BUILT_TEAM = dedent`
  const { EntitySchema } = require("typeorm");

  exports.TeamSchema = new EntitySchema({
    name: "Team",
    tableName: "teams",
    columns: { id: { type: "int", primary: true } },
  });
`;

const SELECT_MEMBER =
  'SELECT "m"."id" AS "m_id", "m"."full_name" AS "m_full_name", "m"."team_id" AS "m_team_id" FROM "members" "m"';

describe("a query builder on an entity schema", () => {
  let folder!: string;
  let driver!: PluginTestDriver;

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(__dirname, "project-"));
    driver = createDriver("data-source.ts");
    writeFile("data-source.ts", DATA_SOURCE);
    writeFile("member.ts", MEMBER);
    writeFile("team.ts", TEAM);
  });

  afterEach(() => {
    driver.teardown();
    fs.rmSync(folder, { recursive: true });
  });

  it.each([
    ["a repository", 'members.createQueryBuilder("m").getMany()', SELECT_MEMBER],
    ["a manager", 'manager.createQueryBuilder(MemberSchema, "m").getMany()', SELECT_MEMBER],
    [
      "a join",
      'members.createQueryBuilder("m").select("t.id", "id").innerJoin(TeamSchema, "t", "t.id = m.team").getRawMany()',
      'SELECT "t"."id" AS "id" FROM "members" "m" INNER JOIN "teams" "t" ON "t"."id" = "m"."team_id"',
    ],
    [
      "an insert",
      "manager.createQueryBuilder().insert().into(TeamSchema).values({ id: 1 }).execute()",
      'INSERT INTO "teams"("id") VALUES ($1)',
    ],
    [
      "an update",
      'manager.createQueryBuilder().update(MemberSchema).set({ fullName: "Ann" }).where("id = 1").execute()',
      'UPDATE "members" SET "full_name" = $1 WHERE "id" = 1',
    ],
  ])("should build the query of %s", (_, code, sql) => {
    // ACT
    const query = buildSql(code);

    // ASSERT
    expect(query).toEqual({ sql });
  });

  it.each([
    ["a query", 'manager.createQueryBuilder(ClubSchema, "c")'],
    ["a repository", 'manager.getRepository(ClubSchema).createQueryBuilder("c")'],
    [
      "a repository in a variable",
      'const clubs = manager.getRepository(ClubSchema);\nclubs.createQueryBuilder("c")',
    ],
    [
      "a repository with more methods",
      'manager.getRepository(ClubSchema).extend({}).createQueryBuilder("c")',
    ],
    [
      "a repository in a class field",
      'class Clubs { items = manager.getRepository(ClubSchema); }\nnew Clubs().items.createQueryBuilder("c")',
    ],
  ])("should use the schema that %s names when its type has another one", (_, code) => {
    // ARRANGE
    writeFile("club.ts", CLUB);
    writeFile(
      "data-source.ts",
      DATA_SOURCE.replace("TeamSchema]", "TeamSchema, ClubSchema]").concat(
        '\nimport { ClubSchema } from "./club";',
      ),
    );

    // ACT
    const query = buildSql(
      `import { ClubSchema } from "${path.join(folder, "club")}";\n${code}.getMany()`,
    );

    // ASSERT
    expect(query).toEqual({ sql: 'SELECT "c"."id" AS "c_id" FROM "clubs" "c"' });
  });

  it("should build a query on the source of a schema that is listed as a built file", () => {
    // ARRANGE
    writeFile("data-source.ts", DATA_SOURCE.replace("./team", "./built-team"));
    writeFile("built-team.js", BUILT_TEAM);

    // ACT
    const query = buildSql('manager.createQueryBuilder(TeamSchema, "t").getMany()');

    // ASSERT
    expect(query).toEqual({ sql: 'SELECT "t"."id" AS "t_id" FROM "teams" "t"' });
  });

  it.each(["teams", "Team"])(
    "should leave a schema whose %s differs from the built one",
    (name) => {
      // ARRANGE
      writeFile("data-source.ts", DATA_SOURCE.replace("./team", "./built-team"));
      writeFile("built-team.js", BUILT_TEAM);
      writeFile("team.ts", TEAM.replace(`"${name}"`, '"clubs"'));

      // ACT
      const query = buildSql('manager.createQueryBuilder(TeamSchema, "t").getMany()');

      // ASSERT
      expect(query).toEqual({ skipped: true });
    },
  );

  it("should count a schema with a named and a default export once", () => {
    // ARRANGE
    writeFile("team.ts", `${TEAM}\nexport default TeamSchema;`);

    // ACT
    const query = buildSql('teams.createQueryBuilder("t").getMany()');

    // ASSERT
    expect(query).toEqual({ sql: 'SELECT "t"."id" AS "t_id" FROM "teams" "t"' });
  });

  it("should build a query next to a schema with an unknown relation", () => {
    // ARRANGE
    writeFile("data-source.ts", DATA_SOURCE.replace("[MemberSchema, TeamSchema]", "[]"));
    writeFile("member.ts", MEMBER.replace('target: "Team"', 'target: "Club"'));
    buildSql('members.createQueryBuilder("m").getMany()');

    // ACT
    const query = buildSql('teams.createQueryBuilder("t").getMany()');

    // ASSERT
    expect(query).toEqual({ sql: 'SELECT "t"."id" AS "t_id" FROM "teams" "t"' });
  });

  it("should accept a file that exports settings which fail on an unknown name", () => {
    // ARRANGE
    writeFile("env.ts", STRICT_ENV);
    writeFile("data-source.ts", EMPTY_DATA_SOURCE);

    // ACT
    const query = buildSql('teams.createQueryBuilder("t").getMany()');

    // ASSERT
    expect(query).toEqual({ sql: 'SELECT "t"."id" AS "t_id" FROM "teams" "t"' });
  });

  it("should build a query on a schema whose class is not exported", () => {
    // ARRANGE
    writeFile(
      "team.ts",
      TEAM.replace("export type Team = { id: number };", "class Team { id!: number; }")
        .replace("columns:", "target: Team,\n  columns:")
        .concat("\nexport type { Team };"),
    );

    // ACT
    const query = buildSql('manager.createQueryBuilder(TeamSchema, "t").getMany()');

    // ASSERT
    expect(query).toEqual({ sql: 'SELECT "t"."id" AS "t_id" FROM "teams" "t"' });
  });

  it("should build a query on a class whose schema is in another file", () => {
    // ARRANGE
    writeFile("team-class.ts", "export class Team { id!: number; }");
    writeFile(
      "team.ts",
      TEAM.replace("export type Team = { id: number };", 'import { Team } from "./team-class";')
        .replace("columns:", "target: Team,\n  columns:")
        .concat("\nexport type { Team };"),
    );

    // ACT
    const query = buildSql('teams.createQueryBuilder("t").getMany()');

    // ASSERT
    expect(query).toEqual({ sql: 'SELECT "t"."id" AS "t_id" FROM "teams" "t"' });
  });

  it("should use the schemas that a query imports when the data source lists none", () => {
    // ARRANGE
    writeFile("data-source.ts", DATA_SOURCE.replace("[MemberSchema, TeamSchema]", "[]"));

    // ACT
    const query = buildSql('teams.createQueryBuilder("t").getMany()');

    // ASSERT
    expect(query).toEqual({ sql: 'SELECT "t"."id" AS "t_id" FROM "teams" "t"' });
  });

  it("should leave a schema to the data source that lists it, also when both have one of that name", () => {
    // ARRANGE
    writeFile("other-team.ts", TEAM.replace("teams", "clubs"));
    writeFile("second-data-source.ts", DATA_SOURCE.replace("./team", "./other-team"));
    const secondDriver = createDriver("second-data-source.ts");

    // ACT
    const query = buildSql('teams.createQueryBuilder("t").getMany()', secondDriver);
    secondDriver.teardown();

    // ASSERT
    expect(query).toEqual({ skipped: true });
  });

  it("should skip a type that has two schemas", () => {
    // ARRANGE
    writeFile(
      "team.ts",
      `${TEAM}\nexport const ClubSchema = new EntitySchema<Team>(TeamSchema.options);`,
    );

    // ACT
    const query = buildSql('teams.createQueryBuilder("t").getMany()');

    // ASSERT
    expect(query).toEqual({ skipped: true });
  });

  function createDriver(dataSource: string): PluginTestDriver {
    return new PluginTestDriver({
      projectDir: path.resolve(__dirname, ".."),
      plugin: plugin.factory({ dataSource: path.join(folder, dataSource) }),
    });
  }

  function buildSql(code: string, source = driver) {
    return source.toBuilderSQL(dedent`
      import type { EntityManager, Repository } from "typeorm";
      import { MemberSchema, type Member } from "${path.join(folder, "member")}";
      import { TeamSchema, type Team } from "${path.join(folder, "team")}";

      declare const manager: EntityManager;
      declare const members: Repository<Member>;
      declare const teams: Repository<Team>;
      ${code};
    `);
  }

  function writeFile(name: string, source: string): void {
    fs.writeFileSync(path.join(folder, name), source);
  }
});
