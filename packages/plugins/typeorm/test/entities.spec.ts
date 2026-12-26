import dedent from "dedent";
import { describe, expect, it } from "vitest";
import { toDataSource, toMigration, TypeormProjects } from "./typeorm-project";

const DECORATORS = JSON.stringify({
  compilerOptions: { experimentalDecorators: true, emitDecoratorMetadata: true },
});

const ROLE_ENTITY = dedent`
  import { Column, Entity, PrimaryGeneratedColumn } from "typeorm";

  @Entity()
  export class Role {
    @PrimaryGeneratedColumn()
    id: number;

    @Column()
    name: string;
  }
`;

const MEMBER_ENTITY = dedent`
  import { Entity, ManyToOne, PrimaryColumn } from "typeorm";
  import { Role } from "./role.entity";

  @Entity()
  export class Member {
    @PrimaryColumn()
    id: number;

    @ManyToOne(() => Role)
    role: Role;
  }
`;

const ROLE_TABLE = "id SERIAL PRIMARY KEY, name VARCHAR NOT NULL";

const CREATE_ROLE = toMigration(
  "CreateRole1700000000000",
  `await queryRunner.query("CREATE TABLE role (${ROLE_TABLE})");`,
);

const SAVE_ROLE = toRoleSeed('await queryRunner.manager.save(Role, { name: "admin" });');

const ROLE_PROJECT = {
  "tsconfig.json": DECORATORS,
  "src/role.entity.ts": ROLE_ENTITY,
  "src/migrations/1-create-role.ts": CREATE_ROLE,
  "src/migrations/2-seed-role.ts": SAVE_ROLE,
};

const IMPORT_ROLE = 'import { Role } from "./role.entity";';
const IMPORT_MEMBER = 'import { Member } from "./member.entity";';

describe("the entities of a data source", () => {
  const projects = TypeormProjects.use();

  it("should be there for a migration that saves one", async () => {
    // ARRANGE
    const project = projects.create({
      ...ROLE_PROJECT,
      "src/migrations/2-seed-role.ts": toRoleSeed(dedent`
        await queryRunner.manager.save(Role, { name: "admin" });
        await queryRunner.manager.insert(Role, { name: "editor" });
      `),
      "src/data-source.ts": toDataSource(
        'entities: [Role], migrations: ["src/migrations/*.ts"]',
        IMPORT_ROLE,
      ),
    });

    // ACT
    await projects.build(project);

    // ASSERT
    const roles = await listRoles();
    expect(roles).toEqual(["admin", "editor"]);
  });

  it.each([
    {
      lists: "entities as a glob and migrations as classes",
      options: 'entities: ["src/*.entity.ts"], migrations: Object.values(migrations)',
      header: 'import * as migrations from "./migrations/all";',
    },
    {
      lists: "both as globs, one of which matches nothing",
      options: `entities: ["dist/*.entity.js", "src/*.entity.ts"], migrations: ["src/migrations/*-*.ts"]`,
    },
  ])(
    "should be the classes the migrations import when it lists $lists",
    async ({ options, header }) => {
      // ARRANGE
      const project = projects.create({
        ...ROLE_PROJECT,
        "src/migrations/all.ts": dedent`
          export * from "./1-create-role";
          export * from "./2-seed-role";
        `,
        "src/data-source.ts": toDataSource(options, header),
      });

      // ACT
      await projects.build(project);

      // ASSERT
      const roles = await listRoles();
      expect(roles).toEqual(["admin"]);
    },
  );

  it("should be there when two of them import each other", async () => {
    // ARRANGE
    const project = projects.create({
      ...ROLE_PROJECT,
      "src/role.entity.ts": dedent`
        import { Column, Entity, OneToOne, PrimaryGeneratedColumn } from "typeorm";
        import { Policy } from "./policy.entity";

        @Entity()
        export class Role {
          @PrimaryGeneratedColumn()
          id: number;

          @Column()
          name: string;

          @OneToOne(() => Policy, (policy) => policy.role)
          policy: Policy;
        }
      `,
      "src/policy.entity.ts": dedent`
        import { Entity, JoinColumn, OneToOne, PrimaryColumn } from "typeorm";
        import { Role } from "./role.entity";

        @Entity()
        export class Policy {
          @PrimaryColumn()
          id: number;

          @OneToOne(() => Role, (role) => role.policy)
          @JoinColumn()
          role: Role;
        }
      `,
      "src/data-source.ts": toDataSource(
        'entities: ["src/*.entity.ts"], migrations: ["src/migrations/*.ts"]',
      ),
    });

    // ACT
    await projects.build(project);

    // ASSERT
    const roles = await listRoles();
    expect(roles).toEqual(["admin"]);
  });

  it("should get their table names from the prefix and the naming strategy", async () => {
    // ARRANGE
    const project = projects.create({
      ...ROLE_PROJECT,
      "src/migrations/1-create-role.ts": toMigration(
        "CreateRole1700000000000",
        `await queryRunner.query("CREATE TABLE app_roles (${ROLE_TABLE})");`,
      ),
      "src/data-source.ts": toDataSource(
        dedent`
          entityPrefix: "app_",
          namingStrategy: new PluralNames(),
          entities: [Role],
          migrations: ["src/migrations/*.ts"],
        `,
        dedent`
          import { DefaultNamingStrategy } from "typeorm";
          ${IMPORT_ROLE}

          class PluralNames extends DefaultNamingStrategy {
            tableName(target: string) {
              return target.toLowerCase() + "s";
            }
          }
        `,
      ),
    });

    // ACT
    await projects.build(project);

    // ASSERT
    const roles = await projects.getSql()`SELECT name FROM app_roles`;
    expect(roles).toEqual([{ name: "admin" }]);
  });

  it.each([
    { problem: "a glob that matches nothing", entities: '["dist/*.entity.js"]' },
    { problem: "a class without its related one", entities: "[Member]" },
  ])("should not stop migrations that don't need them with $problem", async ({ entities }) => {
    // ARRANGE
    const project = projects.create({
      ...ROLE_PROJECT,
      "src/member.entity.ts": MEMBER_ENTITY,
      "src/data-source.ts": toDataSource(
        `entities: ${entities}, migrations: ["src/migrations/1-*.ts"]`,
        IMPORT_MEMBER,
      ),
    });

    // ACT
    await projects.build(project);

    // ASSERT
    const applied = await projects.listAppliedMigrations();
    expect(applied).toEqual(["CreateRole1700000000000"]);
  });

  it.each([
    {
      problem: "a glob that matches nothing",
      entities: '["dist/*.entity.js"]',
      reason: /No entity file matches ".*dist\/\*\.entity\.js"\.$/,
    },
    {
      problem: "a class without its related one",
      entities: "[Member]",
      reason: /TypeORM can't read your entities: Entity metadata for Member#role was not found/,
    },
  ])("should explain a migration that misses one with $problem", async ({ entities, reason }) => {
    // ARRANGE
    const project = projects.create({
      ...ROLE_PROJECT,
      "src/member.entity.ts": MEMBER_ENTITY,
      "src/data-source.ts": toDataSource(
        `entities: ${entities}, migrations: ["src/migrations/*.ts"]`,
        IMPORT_MEMBER,
      ),
    });

    // ACT
    const build = projects.build(project);

    // ASSERT
    await expect(build).rejects.toThrow(
      'TypeORM migration failed (in "SeedRole1700000000001"): No metadata for "Role" was found.',
    );

    await expect(build).rejects.toThrow(reason);
  });

  async function listRoles() {
    const rows = await projects.getSql()`SELECT name FROM role`;
    return rows.map(({ name }) => name);
  }
});

function toRoleSeed(seed: string): string {
  return dedent`
    import { Role } from "../role.entity";

    ${toMigration("SeedRole1700000000001", seed)}
  `;
}
