import { PluginTestDriver } from "@ts-safeql/plugin-utils/testing";
import dedent from "dedent";
import fs from "fs";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import plugin from "../src/index";

const toEntity = (name: string) => dedent`
  import { Entity, PrimaryColumn } from "typeorm";

  @Entity()
  export class ${name} {
    @PrimaryColumn("int")
    id!: number;
  }
`;

describe("the files of a project with a query builder", () => {
  let folder!: string;
  let driver!: PluginTestDriver;

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(__dirname, "project-"));

    driver = new PluginTestDriver({
      projectDir: path.resolve(__dirname, ".."),
      plugin: plugin.factory({ dataSource: path.join(folder, "data-source.ts") }),
    });
  });

  afterEach(() => {
    driver.teardown();
    fs.rmSync(folder, { recursive: true });
  });

  it("should find a relation by name in the files that the data source lists", () => {
    // ARRANGE
    writeDataSource();
    writeFile(
      "member.ts",
      dedent`
        import { Entity, ManyToOne, PrimaryColumn } from "typeorm";
        import type { Team } from "./team.entity";

        @Entity()
        export class Member {
          @PrimaryColumn("int")
          id!: number;

          @ManyToOne("Team")
          team!: Team;
        }
      `,
    );
    writeFile("team.entity.ts", toEntity("Team"));

    // ACT
    const query = buildSql();

    // ASSERT
    expect(query).toEqual({
      sql: 'SELECT "m"."id" AS "m_id", "m"."teamId" AS "m_teamId" FROM "member" "m"',
    });
  });

  it("should build a query on an entity of a built package", () => {
    // ARRANGE
    writeDataSource();
    writeFile("member.d.ts", "export declare class Member { id: number; }");
    writeFile(
      "member.js",
      dedent`
        const { Entity, PrimaryColumn } = require("typeorm");

        class Member {}
        PrimaryColumn("int")(Member.prototype, "id");
        Entity()(Member);
        exports.Member = Member;
      `,
    );

    // ACT
    const query = buildSql();

    // ASSERT
    expect(query).toEqual({ sql: 'SELECT "m"."id" AS "m_id" FROM "member" "m"' });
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

  function buildSql() {
    return driver.toBuilderSQL(dedent`
      import type { Repository } from "typeorm";
      import { Member } from "${path.join(folder, "member")}";

      declare const members: Repository<Member>;
      members.createQueryBuilder("m").getMany();
    `);
  }

  function writeDataSource(pattern = "/*.entity{.ts,.js}"): void {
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
