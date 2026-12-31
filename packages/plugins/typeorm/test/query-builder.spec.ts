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

const secondPackagePlugin = {
  ...typeormPlugin,
  config: { dataSource: "test/ts-fixture/second-package/data-source.ts" },
};

const membersPlugin = {
  ...typeormPlugin,
  config: { dataSource: "test/ts-fixture/members-data-source.ts" },
};

const badgesPlugin = {
  ...typeormPlugin,
  config: { dataSource: "test/ts-fixture/second-package/badges-data-source.ts" },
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
    team_id INTEGER NOT NULL REFERENCES teams (id),
    UNIQUE (first_name, team_id)
  );

  CREATE TABLE badges (id SERIAL PRIMARY KEY);

  CREATE TABLE audit_log (message TEXT NOT NULL);

  CREATE TABLE places (
    id SERIAL PRIMARY KEY,
    title TEXT NOT NULL,
    city TEXT NOT NULL,
    latitude INTEGER NOT NULL,
    longitude INTEGER NOT NULL,
    owner_id INTEGER NOT NULL REFERENCES teams (id),
    team_id INTEGER NOT NULL REFERENCES teams (id)
  );
`;

const badgesSchema = "CREATE TABLE badges (id SERIAL PRIMARY KEY, title TEXT NOT NULL);";

const toSource = (code: string) => dedent`
  import { In, Not as IsNot, Raw, Repository, type DataSource, type EntityManager, type QueryRunner } from "typeorm";
  import Badge from "./entity/badge";
  import { Member } from "./entity/member";
  import { Pet } from "./entity/pet";
  import { Address, Location, Place } from "./entity/place";
  import { Team } from "./entity/team";

  declare const dataSource: DataSource;
  declare const manager: EntityManager;
  declare const queryRunner: QueryRunner;
  declare const members: Repository<Member>;
  declare const badges: Repository<Badge>;
  declare const pets: Repository<Pet>;
  declare const places: Repository<Place>;
  declare const address: Address;
  declare const location: Location;
  declare const name: string;
  declare const teamIds: number[];
  declare const team: Team;
  declare const member: Member;
  declare const rows: Partial<Member>[];
  declare const patch: Partial<Member>;
  declare const others: Record<string, unknown>;
  declare const direction: "ASC" | "DESC";
  declare const column: "m.firstName" | "m.visits";
  declare const isNamed: boolean;

  ${code}
`;

describe("query builder", () => {
  const withConnection = usePluginTestDatabase({ plugins: [typeormPlugin], schema });
  const withSecondPackage = usePluginTestDatabase({ plugins: [secondPackagePlugin], schema });
  const withMembers = usePluginTestDatabase({ plugins: [membersPlugin], schema });
  const withBadges = usePluginTestDatabase({ plugins: [badgesPlugin], schema: badgesSchema });

  ruleTester.run("check-sql", rules["check-sql"], {
    valid: [
      {
        name: "should accept entities read from a repository, a manager and a data source",
        options: withConnection(),
        code: toSource(dedent`
          members.createQueryBuilder("m").where("m.firstName = :name", { name }).getMany();
          manager.createQueryBuilder(Member, "m", queryRunner).leftJoinAndSelect("m.team", "t").getOne();
          dataSource.getRepository(Team).createQueryBuilder("t").innerJoin("t.members", "m").getCount();
        `),
      },
      {
        name: "should accept the rows of a join with groups and parameters",
        options: withConnection(),
        code: toSource(dedent`
          members
            .createQueryBuilder("m")
            .innerJoin("m.team", "t")
            .select("t.name", "team")
            .addSelect("COUNT(*)::int", "members")
            .where("t.id IN (:...teamIds)", { teamIds })
            .groupBy("t.name")
            .orderBy("t.name", direction)
            .limit(teamIds.length)
            .getRawMany<{ team: string; members: number }>();
        `),
      },
      {
        name: "should accept inserts, updates and deletes",
        options: withConnection(),
        code: toSource(dedent`
          members.createQueryBuilder().insert().values({ firstName: name, team }).execute();
          members.createQueryBuilder().insert().values(member).execute();
          members.createQueryBuilder().insert().values({ ...patch, firstName: name }).execute();
          members.createQueryBuilder().insert().values({ firstName: name, ...others }).execute();
          dataSource.createQueryBuilder().insert().values(rows).into(Member).execute();
          members.createQueryBuilder().insert().values([members.create({ firstName: name, team })]).execute();
          places.createQueryBuilder().insert().values({ title: name, address, team }).execute();
          places.createQueryBuilder().insert()
            .values({ title: name, address: { city: name, location, owner: team }, teamId: 1 }).execute();
          manager.createQueryBuilder().update(Member, patch).where("id = 1").execute();
          dataSource.createQueryBuilder().insert().into(Member).values(rows)
            .orUpdate(["nickname"], ["first_name", "team_id"]).execute();
          members.createQueryBuilder().update().set({ visits: () => "visits + 1" })
            .where("id = :id", { id: 1 }).returning("visits").execute();
          manager.createQueryBuilder().delete().from(Member).where("firstName = :name", { name }).execute();
        `),
      },
      {
        name: "should accept a cached query",
        options: withConnection(),
        code: toSource('members.createQueryBuilder("m").cache(60000).getMany();'),
      },
      {
        name: "should accept lists that grow",
        options: withConnection(),
        code: toSource(dedent`
          const ids: number[] = [];
          ids.push(1);
          members.createQueryBuilder("m").where("m.id IN (:...ids)", { ids }).getMany();
          const parameters = { ids: [] as number[] };
          parameters.ids.push(1);
          members.createQueryBuilder("m").where("m.id IN (:...ids)", parameters).getMany();
          const columns = ["m.id"];
          columns.push("m.visits");
          members.createQueryBuilder("m").select(columns).getRawMany<{ m_id: number; m_visits: number }>();
        `),
      },
      {
        name: "should leave SQL that is only known when the code runs",
        options: withConnection(),
        code: toSource(dedent`
          members.createQueryBuilder("m").where(name).getMany();
          declare const parameters: { name: string; [other: string]: string };
          members.createQueryBuilder("m").where("m.age = :age", parameters).getMany();
          declare const filter: { nickname?: string };
          members.createQueryBuilder("m").select("m.nickname", "nickname")
            .where(filter).getRawMany<{ nickname: string | null }>();
          members.createQueryBuilder("m").select([name]).getRawMany();
          members.createQueryBuilder("m").select(["m.id", ...[name]]).getRawMany();
          members.createQueryBuilder("m").select(column, "value").getRawOne<{ value: string | number }>();
          members.createQueryBuilder("m").select("m.nickname", "nickname")
            .where(isNamed ? "m.nickname IS NOT NULL" : "m.visits > 0").getRawMany<{ nickname: string | null }>();
          members.createQueryBuilder("m").orderBy(isNamed ? "m.missing" : name).getMany();
          members.createQueryBuilder("m")
            .setFindOptions({ select: { id: true, firstName: isNamed } }).getRawMany<{ m_id: number }>();
          declare const teams: Repository<Team>;
          (isNamed ? members : teams).createQueryBuilder("r").where("r.missing = 1").getMany();
          members.createQueryBuilder("m").where({ firstName: Raw(name) }).getMany();
          members.createQueryBuilder("m").where({ firstName: Raw((alias) => alias + " = 'a'") }).getMany();
          members.createQueryBuilder().insert().values().execute();
          dataSource.createQueryBuilder().insert().into("audit_log").values(others).execute();
          members.createQueryBuilder("m").where("m.visits = :visits", { name, ...others }).getMany();
          function list<T extends object>(repository: Repository<T>) {
            return repository.createQueryBuilder("m").where("m.missing = 1").getMany();
          }
        `),
      },
      {
        name: "should accept both sides of a choice",
        options: withConnection(),
        code: toSource(dedent`
          members.createQueryBuilder("m").where(isNamed ? "m.nickname IS NOT NULL" : "m.visits > 0").getMany();
          members.createQueryBuilder(isNamed ? "a" : "b").where(isNamed ? "a.visits > 0" : "b.visits > 1").getMany();
          members.createQueryBuilder("m").select(isNamed ? "m.nickname" : "m.visits", "value")
            .getRawMany<{ value: string | number | null }>();
          members.createQueryBuilder(isNamed ? "a" : "b").where(!isNamed ? "b.visits > 1" : "a.visits > 0").getMany();
          members.createQueryBuilder(isNamed && name ? "a" : "b")
            .where(isNamed ? (name ? "a.visits > 0" : "b.visits > 1") : "b.visits > 2").getMany();
          declare const kind: "a" | "b";
          members.createQueryBuilder(kind === "a" ? "a" : "b").where(kind === "b" ? "b.id > 1" : "a.id > 1").getMany();
          members.createQueryBuilder(name ? "a" : "b").where(name === "" ? "b.id > 1" : "a.id > 1").getMany();
        `),
      },
      {
        name: "should check only the side that a helper's arguments lead to",
        options: withConnection(),
        code: toSource(dedent`
          const nameOf = (isTeam: boolean) => (isTeam ? "team.name" : "m.firstName");
          const columnOf = (alias: string, column?: string) => (column ? \`\${alias}.\${column}\` : \`\${alias}.id\`);
          const idOf = (kind: "team" | "member" | "guest") => (kind === "team" ? "team.id" : "m.id");
          const visitsOf = (alias: string, column?: string) => \`\${alias}.\${column !== undefined ? column : "visits"}\`;
          members.createQueryBuilder("m").where(\`\${nameOf(false)} = :name\`, { name }).getMany();
          members.createQueryBuilder("m").where(\`\${columnOf("m", "visits")} > \${columnOf("m")}\`).getMany();
          members.createQueryBuilder("m").where(\`\${idOf("member")} = 1\`).orderBy(visitsOf("m")).getMany();
          const givenOf = (column?: string) => (column != null ? \`m.\${column}\` : "team.id");
          const isOver = (visits: number) => (visits > 1 ? "m.visits > 1" : "team.id > 1");
          members.createQueryBuilder("m").where(isOver(2)).orderBy(givenOf("visits")).getMany();
          const pathOf = (name: string) => (name.includes(".") ? name : \`m.\${name}\`);
          members.createQueryBuilder("m").where(\`\${pathOf("firstName")} = :name\`, { name }).getMany();
          const sortOf = (options: { isTeam: boolean }) => (options.isTeam ? "team.id" : "m.id");
          members.createQueryBuilder("m").orderBy(sortOf({ isTeam: false })).getMany();
          const orderOf = ({ isTeam }: { isTeam: boolean }) => (isTeam ? "team.id" : "m.id");
          members.createQueryBuilder("m").orderBy(orderOf({ isTeam: false })).getMany();
          members.createQueryBuilder("m").orderBy(givenOf(isNamed ? "id" : "visits")).getMany();
          members.createQueryBuilder("m").where(\`\${idOf(isNamed ? "member" : "guest")} = 1\`).getMany();
          const firstOf = (names: string[]) => (names.length === 0 ? "team.id" : "m.id");
          members.createQueryBuilder("m").orderBy(firstOf([name])).getMany();
        `),
      },
      {
        name: "should leave a query with more than 64 versions",
        options: withConnection(),
        code: toSource(dedent`
          declare const is: Record<"a" | "b" | "c" | "d" | "e" | "f" | "g", boolean>;
          members.createQueryBuilder("m").where("m.age = 1")
            .andWhere(is.a ? "m.id > 1" : "m.id < 1").andWhere(is.b ? "m.id > 2" : "m.id < 2")
            .andWhere(is.c ? "m.id > 3" : "m.id < 3").andWhere(is.d ? "m.id > 4" : "m.id < 4")
            .andWhere(is.e ? "m.id > 5" : "m.id < 5").andWhere(is.f ? "m.id > 6" : "m.id < 6")
            .andWhere(is.g ? "m.id > 7" : "m.id < 7").getMany();
        `),
      },
    ],
    invalid: [
      ...[
        "getMany",
        "getManyAndCount",
        "getOne",
        "getOneOrFail",
        "getRawMany",
        "getRawOne",
        "getRawAndEntities",
        "getCount",
        "getExists",
      ].map((method) => ({
        name: `should report a property the entity doesn't have before ${method}()`,
        options: withConnection(),
        code: toSource(`members.createQueryBuilder("m").where("m.age > 18").${method}();`),
        errors: [{ messageId: "invalidQuery" as const }],
      })),
      {
        name: "should report an error at the condition that has it",
        options: withConnection(),
        code: toSource(dedent`
          members
            .createQueryBuilder("m")
            .leftJoin("m.team", "t", "t.id = 'one'")
            .where("m.firstName = :name", { name })
            .getMany();
          members
            .createQueryBuilder("m")
            .where("m.firstName = :name", { name })
            .andWhere("m.visits = 'two'")
            .getMany();
          members
            .createQueryBuilder("m")
            .where((qb) => {
              return "m.id IN " + qb.subQuery().select("t.id").from(Team, "t").where("t.id = 'three'").getQuery();
            })
            .getMany();
          members
            .createQueryBuilder("m")
            .select("m.firstName", "name")
            .groupBy("m.firstName")
            .having(isNamed ? "count(*) = 'four'" : "count(*) = 4")
            .getRawMany();
        `),
        errors: [
          { messageId: "invalidQuery", line: 30, column: 26, endLine: 30, endColumn: 40 },
          { messageId: "invalidQuery", line: 36, column: 11, endLine: 36, endColumn: 29 },
          { messageId: "invalidQuery", line: 41, column: 74, endLine: 41, endColumn: 90 },
          { messageId: "invalidQuery", line: 48, column: 9, endLine: 48, endColumn: 55 },
        ],
      },
      {
        name: "should report a column that only the entity has at the method that runs the query",
        options: withConnection(),
        code: toSource(dedent`
          badges.createQueryBuilder("b").getMany();
          dataSource
            .getRepository(Badge)
            .createQueryBuilder("b")
            .getOne();
        `),
        errors: [
          { messageId: "invalidQuery", line: 28, column: 32, endLine: 28, endColumn: 39 },
          { messageId: "invalidQuery", line: 32, column: 2, endLine: 32, endColumn: 8 },
        ],
      },
      {
        name: "should report a wrong condition next to values that are only known when the code runs",
        options: withConnection(),
        code: toSource(dedent`
          members.createQueryBuilder("m").where("m.age = :name").setParameter("name", name).getMany();
          members.createQueryBuilder("m").where("m.age = ANY(:ages)", { ages: [...teamIds] }).getMany();
          const ages = [18, 21] as const;
          members.createQueryBuilder("m").where("m.age IN (:...ages)", { ages }).getMany();
          const parameters = { name, teamIds };
          members.createQueryBuilder("m").where("m.age IN (:...teamIds)", parameters).getMany();
          members.createQueryBuilder("m").where("m.age = :name", { ...parameters }).getMany();
          members.createQueryBuilder("m").where({ team: { id: teamIds.length } }).andWhere("m.age = 1").getMany();
          members.createQueryBuilder("m").where("m.age = 1").limit(isNamed ? 1 : 2)
            .orderBy({ "m.joinedAt": { order: direction, nulls: "NULLS LAST" } }).getMany();
          declare const optional: { name?: string };
          members.createQueryBuilder("m").where("m.age = :name", optional).getMany();
          members.createQueryBuilder("m").where("m.age = 1").setParameters({ list: {} }).getMany();
          members.createQueryBuilder("m").where("m.age = 1 OR :json = '{}'", { json: {} }).getMany();
          members.createQueryBuilder("m").where("m.age = 1").orderBy("m.id", direction).getMany();
        `),
        errors: Array.from({ length: 11 }, () => ({ messageId: "invalidQuery" as const })),
      },
      {
        name: "should report either side of a choice",
        options: withConnection(),
        code: toSource(dedent`
          members.createQueryBuilder("m").where(isNamed ? "m.age = 1" : "m.visits = 1").getMany();
          members.createQueryBuilder("m").where(isNamed ? "m.visits = 1" : "m.age = 1").getMany();
          members.createQueryBuilder("m").where("m.id = 1").orderBy(isNamed ? "m.id" : \`m.\${name ? "visits" : "age"}\`).getMany();
          members.createQueryBuilder("m").where(isNamed ? "m.age = 1" : "m.age = 2").getMany();
          members.createQueryBuilder("m").select(isNamed ? ["m.id"] : ["m.age"]).getMany();
          members.createQueryBuilder("m").where(isNamed ? { visits: 1 } : { id: 1 }).andWhere("m.age = 1").getMany();
          members.createQueryBuilder("m").where({ id: isNamed ? In([1]) : Raw("m.age") }).getMany();
          members.createQueryBuilder("m")
            .where(isNamed ? (name ? "m.age = 1" : "m.id = 1") : name ? "m.id = 2" : "m.id = 3").getMany();
          members.createQueryBuilder("m").where("m.age = 1").take(isNamed ? 10 : undefined).getMany();
          members.createQueryBuilder("m").where("m.age = 1").orderBy("m.id", isNamed ? "ASC" : undefined).getMany();
          const directionOf = (column: string) => (name === column ? "DESC" : "ASC");
          members.createQueryBuilder("m").where("m.age = 1").orderBy("m.id", directionOf("id")).getMany();
          const columnOf = (options: { isAged: boolean }) => (options.isAged ? "m.age" : "m.id");
          declare const options: { isAged: boolean };
          members.createQueryBuilder("m").orderBy(columnOf(options)).getMany();
          const limitOf = (name: string) => (name.length > 3 ? 10 : 20);
          members.createQueryBuilder("m").where("m.age = 1").take(limitOf("team")).getMany();
          const nameOf = (alias: string, isTeam: boolean) => \`\${alias}.\${isTeam ? "name" : "id"}\`;
          members.createQueryBuilder("m").innerJoin("m.team", "t")
            .where(\`\${nameOf("m", isNamed)} IS NOT NULL\`).orderBy(nameOf("t", true)).getMany();
          const aliasOf = (isFirst: boolean) => (isFirst ? "a" : "b");
          members.createQueryBuilder(aliasOf(isNamed)).where(\`\${aliasOf(!isNamed)}.visits > 0\`).getMany();
          members.createQueryBuilder("m").where(isNamed ? "m.age = 1" : "m.id = 1").andWhere(name ? "m.id > 1" : "m.id > 2").getMany();
        `),
        errors: Array.from({ length: 17 }, () => ({ messageId: "invalidQuery" as const })),
      },
      {
        name: "should report a query with 64 versions, not counting choices between values",
        options: withConnection(),
        code: toSource(dedent`
          declare const is: Record<"a" | "b" | "c" | "d" | "e" | "f" | "g", boolean>;
          members.createQueryBuilder("m").where("m.age = 1")
            .andWhere(is.a ? "m.id > 1" : "m.id < 1").andWhere(is.b ? "m.id > 2" : "m.id < 2")
            .andWhere(is.c ? "m.id > 3" : "m.id < 3").andWhere(is.d ? "m.id > 4" : "m.id < 4")
            .andWhere(is.e ? "m.id > 5" : "m.id < 5").andWhere(is.f ? "m.id > 6" : "m.id < 6")
            .setParameter("value", is.g ? 1 : 2).getMany();
          const idOf = () => (is.a ? "m.id" : "m.visits");
          members.createQueryBuilder("m").where("m.age = 1").andWhere(\`\${idOf()} > 1\`)
            .andWhere(\`\${idOf()} > 2\`).andWhere(\`\${idOf()} > 3\`).andWhere(\`\${idOf()} > 4\`)
            .andWhere(\`\${idOf()} > 5\`).andWhere(\`\${idOf()} > 6\`).andWhere(\`\${idOf()} > 7\`).getMany();
        `),
        errors: [{ messageId: "invalidQuery" }, { messageId: "invalidQuery" }],
      },
      {
        name: "should report a query next to an entity whose relation can't be found",
        options: withConnection(),
        code: toSource(dedent`
          pets.createQueryBuilder("p").where("p.missing = 1").getMany();
          badges.createQueryBuilder("b").where("b.missing = 1").getMany();
        `),
        errors: [{ messageId: "invalidQuery", line: 29 }],
      },
      {
        name: "should report the last condition when it ends too early",
        options: withConnection(),
        code: toSource('members.createQueryBuilder("m").where("m.id =").getMany()'),
        errors: [{ messageId: "invalidQuery", line: 28, column: 39, endLine: 28, endColumn: 47 }],
      },
      {
        name: "should report a condition that ends too early before the rest of the query",
        options: withConnection(),
        code: toSource(dedent`
          members.createQueryBuilder("m").where("m.id =").andWhere("m.visits = 1").getMany();
          members.createQueryBuilder("m").where("m.id =").limit(3).getMany();
          members.createQueryBuilder("m").leftJoin("m.team", "t", "t.id =").where("m.id = 1").getMany();
        `),
        errors: [
          { messageId: "invalidQuery", line: 28, column: 39, endLine: 28, endColumn: 47 },
          { messageId: "invalidQuery", line: 29, column: 39, endLine: 29, endColumn: 47 },
          { messageId: "invalidQuery", line: 30, column: 57, endLine: 30, endColumn: 65 },
        ],
      },
      {
        name: "should keep a comment that is in a value",
        options: withConnection(),
        code: toSource(dedent`
          members
            .createQueryBuilder("m")
            .where("m.firstName = '/*safeql 999999*/ x'")
            .andWhere("m.visits = '1 /*safeql*/2'")
            .getMany();
        `),
        errors: [{ messageId: "invalidQuery", line: 31, column: 11, endLine: 31, endColumn: 39 }],
      },
      {
        name: "should report an unknown alias where it is used, not in the name of the repository",
        options: withConnection(),
        code: toSource('members.createQueryBuilder("member").where("m.id = 1").getMany();'),
        errors: [{ messageId: "invalidQuery", line: 28, column: 45, endLine: 28, endColumn: 46 }],
      },
      {
        name: "should report a table that is only named in the SQL",
        options: withConnection(),
        code: dedent`
          import type { Repository } from "typeorm";
          import Badge from "./entity/badge";
          declare const repository: Repository<Badge>;
          repository.createQueryBuilder("b").getMany();
        `,
        errors: [{ messageId: "invalidQuery" }],
      },
      {
        name: "should report a wrong condition in a second package with the same entities",
        options: withSecondPackage(),
        code: toSource(
          'members.createQueryBuilder("m").innerJoin("m.team", "t").where("m.age > 18").getMany();',
        ),
        errors: [{ messageId: "invalidQuery" }],
      },
      {
        name: "should check each query only in the database of its entity",
        options: [
          { connections: [...withMembers(), ...withBadges()].flatMap((each) => each.connections) },
        ],
        code: toSource(dedent`
          members.createQueryBuilder("m").where("m.age > 18").getMany();
          badges.createQueryBuilder("b").getMany();
          members.createQueryBuilder("m").where("m.age > 18").getMany();
        `),
        errors: [
          { messageId: "invalidQuery", line: 28 },
          { messageId: "invalidQuery", line: 30 },
        ],
      },
      {
        name: "should report and fix the type of the raw rows of a page",
        options: withConnection(),
        code: toSource(
          'dataSource.getRepository(Team).createQueryBuilder("t").innerJoin("t.members", "m").select("t.name").take(10).getRawAndEntities();',
        ),
        output: toSource(
          'dataSource.getRepository(Team).createQueryBuilder("t").innerJoin("t.members", "m").select("t.name").take(10).getRawAndEntities<{ t_name: string; t_id: number }>();',
        ),
        errors: [{ messageId: "missingTypeAnnotations" }],
      },
      {
        name: "should report a chain on a custom repository, inside and outside its class",
        options: withConnection(),
        code: toSource(dedent`
          class MemberRepository extends Repository<Member> {
            listAdults() {
              return this.createQueryBuilder("m").where("m.age > 18").getMany();
            }
          }

          declare const repository: MemberRepository;
          repository.createQueryBuilder("m").where("m.age > 18").getMany();
        `),
        errors: [{ messageId: "invalidQuery" }, { messageId: "invalidQuery" }],
      },
      {
        name: "should report a chain on a repository that extends a shared one",
        options: withConnection(),
        code: toSource(dedent`
          class BaseRepository<T extends object> extends Repository<T> {}
          class TeamRepository extends BaseRepository<Team> {}

          declare const repository: TeamRepository;
          repository.createQueryBuilder("t").where("t.age > 18").getMany();

          declare const optional: TeamRepository | undefined;
          optional?.createQueryBuilder("t").where("t.age > 18").getMany();
        `),
        errors: [{ messageId: "invalidQuery" }, { messageId: "invalidQuery" }],
      },
      {
        name: "should report a wrong condition next to values of a write",
        options: withConnection(),
        code: toSource(dedent`
          members.createQueryBuilder().delete().where({ id: IsNot(In(teamIds)) }).andWhere("age > 18").execute();
          members.createQueryBuilder().delete().whereInIds(teamIds).andWhere("age > 18").execute();
          members.createQueryBuilder().update().set(patch).where("age > 18").execute();
          members.createQueryBuilder().update().set({ visits: () => name }).where("age > 18").execute();
          dataSource.createQueryBuilder().update("audit_log").set({ message: name })
            .where("age > 18").execute();
          members.createQueryBuilder().update(patch).where("age > 18").execute();
          places.createQueryBuilder().update().set({ address }).where("age > 18").execute();
          places.createQueryBuilder().delete().where({ address }).andWhere("age > 18").execute();
          manager.createQueryBuilder().update(Member).set({ team }).where("age > 18").execute();
        `),
        errors: Array.from({ length: 9 }, () => ({ messageId: "invalidQuery" as const })),
      },
      {
        name: "should report a chain on a manager and on a data source",
        options: withConnection(),
        code: toSource(dedent`
          manager.createQueryBuilder(Member, "m", queryRunner).where("m.age > 18").getMany();
          dataSource.createQueryBuilder(Member, "m").where("m.age > 18").getMany();
          queryRunner.manager.createQueryBuilder().select("m").from(Member, "m").where("m.age > 18").getMany();
        `),
        errors: Array.from({ length: 3 }, () => ({ messageId: "invalidQuery" as const })),
      },
      {
        name: "should report an entity column that the database doesn't have",
        options: withConnection(),
        code: toSource('Badge.createQueryBuilder("b").getMany();'),
        errors: [{ messageId: "invalidQuery" }],
      },
      {
        name: "should report and fix the type of raw rows",
        options: withConnection(),
        code: toSource(
          'members.createQueryBuilder("m").select("COUNT(*)", "total").getRawOne<{ total: number }>();',
        ),
        output: toSource(
          'members.createQueryBuilder("m").select("COUNT(*)", "total").getRawOne<{ total: string }>();',
        ),
        errors: [{ messageId: "incorrectTypeAnnotations" }],
      },
      {
        name: "should report the type of raw rows when some choices can't go together",
        options: withConnection(),
        code: toSource(dedent`
          members.createQueryBuilder(name ? "a" : "b").where(name === "" ? "b.id > 1" : "a.id > 1")
            .select("COUNT(*)", "total").getRawOne<{ total: number }>();
        `),
        output: toSource(dedent`
          members.createQueryBuilder(name ? "a" : "b").where(name === "" ? "b.id > 1" : "a.id > 1")
            .select("COUNT(*)", "total").getRawOne<{ total: string }>();
        `),
        errors: [{ messageId: "incorrectTypeAnnotations" }],
      },
      {
        name: "should report an insert without a required column",
        options: withConnection(),
        code: toSource(dedent`
          members.createQueryBuilder().insert().values({ firstName: name }).execute();
          members.createQueryBuilder().insert().values({ firstName: name } as Member).execute();
        `),
        errors: [{ messageId: "invalidQuery" }, { messageId: "invalidQuery" }],
      },
      {
        name: "should report an upsert on columns that aren't unique",
        options: withConnection(),
        code: toSource(dedent`
          const added: Partial<Member>[] = [];
          members.createQueryBuilder().insert().values(rows).orUpdate(["visits"], ["nickname"]).execute();
          members.createQueryBuilder().insert().values(member).orUpdate(["visits"], ["nickname"]).execute();
          members.createQueryBuilder().insert().values(added).orUpdate(["visits"], ["nickname"]).execute();
        `),
        errors: [
          { messageId: "invalidQuery" },
          { messageId: "invalidQuery" },
          { messageId: "invalidQuery" },
        ],
      },
    ],
  });
});
