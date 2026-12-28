import { PluginTestDriver } from "@ts-safeql/plugin-utils/testing";
import dedent from "dedent";
import fs from "fs";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import plugin from "../src/index";

const toEntity = (name: string, column = "id") => dedent`
  import { Entity, PrimaryColumn } from "typeorm";

  @Entity()
  export class ${name} {
    @PrimaryColumn("int", { name: "${column}" })
    id!: number;
  }
`;

const DATA_SOURCE = dedent`
  import { DataSource } from "typeorm";
  import { Member } from "./member";

  export const dataSource = new DataSource({ type: "postgres", entities: [Member] });
`;

const BUILT_MEMBER = dedent`
  const { Entity, PrimaryColumn } = require("typeorm");

  class Member {}
  PrimaryColumn("int")(Member.prototype, "id");
  Entity()(Member);
  exports.Member = Member;
`;

const MEMBER_OF_TEAM = dedent`
  import { Entity, ManyToOne, PrimaryColumn } from "typeorm";
  import type { Team } from "./team.entity";

  @Entity()
  export class Member {
    @PrimaryColumn("int")
    id!: number;

    @ManyToOne("Team")
    team!: Team;
  }
`;

describe("the files of a project with a query builder", () => {
  let folder!: string;
  let driver!: PluginTestDriver;

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(__dirname, "project-"));
    driver = createDriver("data-source.ts");
  });

  afterEach(() => {
    driver.teardown();
    fs.rmSync(folder, { recursive: true });
  });

  it("should read an entity again after an edit", () => {
    // ARRANGE
    writeFile("data-source.ts", DATA_SOURCE);
    writeFile("member.ts", toEntity("Member"));
    const before = buildSql();

    // ACT
    writeFile("member.ts", toEntity("Member", "member_id"));

    // ASSERT
    expect(before).toEqual({ sql: 'SELECT "m"."id" AS "m_id" FROM "member" "m"' });
    expect(buildSql()).toEqual({
      sql: 'SELECT "m"."member_id" AS "m_member_id" FROM "member" "m"',
    });
  });

  it("should read a data source again after an edit, also when another one was used since", () => {
    // ARRANGE
    writeFile("data-source.ts", DATA_SOURCE);
    writeFile("member.ts", toEntity("Member"));
    fs.mkdirSync(path.join(folder, "second"));
    writeFile("second/data-source.ts", DATA_SOURCE);
    writeFile("second/member.ts", toEntity("Member"));
    const secondDriver = createDriver("second/data-source.ts");
    buildSql();
    buildSql(secondDriver);
    secondDriver.teardown();

    // ACT
    writeFile("data-source.ts", DATA_SOURCE.replace("{ type", '{ entityPrefix: "app_", type'));

    // ASSERT
    expect(buildSql()).toEqual({ sql: 'SELECT "m"."id" AS "m_id" FROM "app_member" "m"' });
  });

  it("should read queries after an edit when two data sources share a folder", () => {
    // ARRANGE
    writeFile("data-source.ts", DATA_SOURCE);
    writeFile("second-data-source.ts", DATA_SOURCE);
    writeFile("member.ts", toEntity("Member"));
    const [first, second] = ["data-source.ts", "second-data-source.ts"].map(createPlugin);
    const inTurns = new PluginTestDriver({
      projectDir: path.resolve(__dirname, ".."),
      plugin: {
        ...first,
        resolveQuery: (context) => {
          first.resolveQuery?.(context);
          second.resolveQuery?.(context);
          return first.resolveQuery?.(context) ?? "skip";
        },
      },
    });
    buildSql(inTurns);

    // ACT
    writeFile("member.ts", toEntity("Member", "member_id"));
    const query = buildSql(inTurns);
    inTurns.teardown();

    // ASSERT
    expect(query).toEqual({ sql: 'SELECT "m"."member_id" AS "m_member_id" FROM "member" "m"' });
  });

  it("should find an entity by name", () => {
    // ARRANGE
    writeFile("data-source.ts", DATA_SOURCE);
    writeFile("member.ts", toEntity("Member", "member_id"));

    // ACT
    const query = driver.toBuilderSQL(dedent`
      import type { DataSource } from "typeorm";

      declare const dataSource: DataSource;
      dataSource.createQueryBuilder().select("m.id", "id").from("Member", "m").getRawMany();
    `);

    // ASSERT
    expect(query).toEqual({ sql: 'SELECT "m"."member_id" AS "id" FROM "member" "m"' });
  });

  it("should find a relation by name in the files that the data source lists", () => {
    // ARRANGE
    writeDataSource();
    writeFile("member.ts", MEMBER_OF_TEAM);
    writeFile("team.entity.ts", toEntity("Team"));

    // ACT
    const query = buildSql();

    // ASSERT
    expect(query).toEqual({
      sql: 'SELECT "m"."id" AS "m_id", "m"."teamId" AS "m_teamId" FROM "member" "m"',
    });
  });

  it("should find a relation by name in a file that is added later", () => {
    // ARRANGE
    writeDataSource();
    writeFile("member.ts", MEMBER_OF_TEAM);
    const before = buildSql();

    // ACT
    writeFile("team.entity.ts", toEntity("Team"));

    // ASSERT
    expect(before).toEqual({ skipped: true });
    expect(buildSql()).toEqual({
      sql: 'SELECT "m"."id" AS "m_id", "m"."teamId" AS "m_teamId" FROM "member" "m"',
    });
  });

  it("should build a query on an entity of a built package", () => {
    // ARRANGE
    writeDataSource();
    writeFile("member.d.ts", "export declare class Member { id: number; }");
    writeFile("member.js", BUILT_MEMBER);

    // ACT
    const query = buildSql();

    // ASSERT
    expect(query).toEqual({ sql: 'SELECT "m"."id" AS "m_id" FROM "member" "m"' });
  });

  it("should leave an entity to the data source that lists it, also when both have one of that name", () => {
    // ARRANGE
    writeFile("data-source.ts", DATA_SOURCE.replace("./member", "./other-member"));
    writeFile("other-member.ts", toEntity("Member"));
    writeFile("second-data-source.ts", DATA_SOURCE);
    writeFile("member.ts", toEntity("Member"));
    const secondDriver = createDriver("second-data-source.ts");

    // ACT
    const queries = [buildSql(), buildSql(secondDriver)];
    secondDriver.teardown();

    // ASSERT
    expect(queries).toEqual([
      { skipped: true },
      { sql: 'SELECT "m"."id" AS "m_id" FROM "member" "m"' },
    ]);
  });

  it("should leave a name to the data source that lists its entity", () => {
    // ARRANGE
    const teamSource = DATA_SOURCE.replaceAll("Member", "Team").replace("member", "team");
    writeFile("data-source.ts", `import "./member";\n${teamSource}`);
    writeFile("team.ts", toEntity("Team"));
    writeFile("member.ts", toEntity("Member"));

    // ACT
    const query = driver.toBuilderSQL(dedent`
      import type { DataSource } from "typeorm";

      declare const dataSource: DataSource;
      dataSource.createQueryBuilder().select("m.id", "id").from("Member", "m").getRawMany();
    `);

    // ASSERT
    expect(query).toEqual({ skipped: true });
  });

  it.each([
    ["a pattern", () => writeDataSource("/*.js")],
    [
      "a class",
      () => writeFile("data-source.ts", DATA_SOURCE.replace("./member", "./built-member")),
    ],
  ])("should build a query on the source of a built entity that is listed as %s", (_, write) => {
    // ARRANGE
    write();
    writeFile("member.ts", toEntity("Member"));
    writeFile("built-member.js", BUILT_MEMBER);

    // ACT
    const query = buildSql();

    // ASSERT
    expect(query).toEqual({ sql: 'SELECT "m"."id" AS "m_id" FROM "member" "m"' });
  });

  it("should build a query on the built file of an entity that is listed as source", () => {
    // ARRANGE
    writeFile("data-source.ts", DATA_SOURCE.replace("./member", "./source-member"));
    writeFile("source-member.ts", toEntity("Member"));
    writeFile("member.d.ts", "export declare class Member { id: number; }");
    writeFile("member.js", BUILT_MEMBER);

    // ACT
    const query = buildSql();

    // ASSERT
    expect(query).toEqual({ sql: 'SELECT "m"."id" AS "m_id" FROM "member" "m"' });
  });

  it("should leave an entity of another table than a built one with the same name", () => {
    // ARRANGE
    writeDataSource("/*.js");
    writeFile("member.ts", toEntity("Member").replace("@Entity()", '@Entity("club_member")'));
    writeFile("built-member.js", BUILT_MEMBER);

    // ACT
    const query = buildSql();

    // ASSERT
    expect(query).toEqual({ skipped: true });
  });

  it("should skip the files next to an entity that TypeORM skips", () => {
    // ARRANGE
    writeDataSource("/*");
    writeFile("member.ts", toEntity("Member"));
    writeFile("team.js", "");
    writeFile("team.js.map", '{ "version": 3, "file": "team.js" }');
    writeFile("team.d.ts", "declare class Team {}\nexport default Team;");

    // ACT
    const query = buildSql();

    // ASSERT
    expect(query).toEqual({ sql: 'SELECT "m"."id" AS "m_id" FROM "member" "m"' });
  });

  it("should report an entity file that can't be loaded", () => {
    // ARRANGE
    writeDataSource();
    writeFile("member.ts", "export class Member {}");
    writeFile("team.entity.ts", 'throw new Error("TEAM_TABLE is not set");');

    // ACT
    const build = () => buildSql();

    // ASSERT
    expect(build).toThrow(/team\.entity\.ts": TEAM_TABLE is not set/);
  });

  it("should name a data source that it can't load, until it can", () => {
    // ARRANGE
    writeFile("member.ts", toEntity("Member"));
    writeFile("data-source.ts", 'import "./member"; throw new Error("DATABASE_URL is not set");');

    // ACT & ASSERT
    expect(buildSql).toThrow(/data-source\.ts": DATABASE_URL is not set/);

    writeFile("member.ts", toEntity("Member", "member_id"));
    writeFile("data-source.ts", DATA_SOURCE);

    expect(buildSql()).toEqual({
      sql: 'SELECT "m"."member_id" AS "m_member_id" FROM "member" "m"',
    });
  });

  function createDriver(dataSource: string): PluginTestDriver {
    return new PluginTestDriver({
      projectDir: path.resolve(__dirname, ".."),
      plugin: createPlugin(dataSource),
    });
  }

  function createPlugin(dataSource: string) {
    return plugin.factory({ dataSource: path.join(folder, dataSource) });
  }

  function buildSql(source = driver) {
    return source.toBuilderSQL(dedent`
      import type { Repository } from "typeorm";
      import { Member } from "${path.join(folder, "member")}";

      declare const members: Repository<Member>;
      members.createQueryBuilder("m").getMany();
    `);
  }

  function writeDataSource(pattern = "/{member,*.entity}{.ts,.js}"): void {
    writeFile(
      "data-source.ts",
      dedent`
        import { DataSource } from "typeorm";

        const entities = [__dirname + "${pattern}"];
        export const dataSource = new DataSource({ type: "postgres", entities });
      `,
    );
  }

  function writeFile(name: string, source: string): void {
    fs.writeFileSync(path.join(folder, name), source);
  }
});
