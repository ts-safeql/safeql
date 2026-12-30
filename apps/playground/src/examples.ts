import type { PlaygroundFiles } from "./checker/checker";

export interface Example extends PlaygroundFiles {
  readonly name: string;
  readonly group: "SQL" | "Libraries";
}

const schema = `CREATE TYPE role AS ENUM ('owner', 'editor', 'viewer');

CREATE TABLE team (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  name text NOT NULL
);

CREATE TABLE person (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  name text NOT NULL,
  bio text,
  role role NOT NULL DEFAULT 'viewer',
  team_id int REFERENCES team (id),
  joined_at timestamptz NOT NULL DEFAULT now()
);
`;

export const examples: readonly Example[] = [
  {
    group: "SQL",
    name: "Result types",
    schema,
    code: `// The type matches the query.
sql<{ id: number; name: string }>\`SELECT id, name FROM person\`;

// "bio" can be null.
sql<{ id: number; bio: string }>\`SELECT id, bio FROM person\`;

// No type yet. SafeQL can write it.
sql\`SELECT name, role, joined_at FROM person\`;
`,
  },
  {
    group: "SQL",
    name: "Mistakes in the SQL",
    schema,
    code: `// A column that doesn't exist.
sql\`SELECT nmae FROM person\`;

// A table that doesn't exist.
sql\`SELECT id FROM people\`;

// A missing GROUP BY.
sql\`SELECT role, count(*) FROM person\`;
`,
  },
  {
    group: "SQL",
    name: "Joins",
    schema,
    code: `// Every person of an inner join has a team.
sql\`
  SELECT person.name, team.name AS team
  FROM person
  JOIN team ON team.id = person.team_id
\`;

// With a left join, the team can be null.
sql<{ name: string; team: string }>\`
  SELECT person.name, team.name AS team
  FROM person
  LEFT JOIN team ON team.id = person.team_id
\`;
`,
  },
  {
    group: "SQL",
    name: "Parameters",
    schema,
    code: `declare const id: number;
declare const name: string;
declare const bio: string | null;

sql<{ name: string }>\`SELECT name FROM person WHERE id = \${id}\`;

// "id" is a number, and "name" is a string.
sql<{ name: string }>\`SELECT name FROM person WHERE id = \${name}\`;

// "name" is NOT NULL, and the value can be null.
sql\`INSERT INTO person (name) VALUES (\${bio})\`;
`,
  },
  {
    group: "SQL",
    name: "JSON",
    schema,
    code: `// SafeQL also types what the JSON functions build.
sql\`
  SELECT
    team.name,
    jsonb_agg(jsonb_build_object('id', person.id, 'bio', person.bio)) AS people
  FROM team
  JOIN person ON person.team_id = team.id
  GROUP BY team.id
\`;
`,
  },
  {
    group: "SQL",
    name: "JSON with a schema",
    schema: `CREATE EXTENSION pg_jsonschema;

CREATE TABLE person (
  id int PRIMARY KEY,
  settings jsonb NOT NULL CHECK (jsonb_matches_schema('{
    "type": "object",
    "properties": {
      "theme": { "enum": ["light", "dark"] },
      "tags": { "type": "array", "items": { "type": "string" } },
      "address": {
        "type": "object",
        "properties": { "city": { "type": "string" } },
        "required": ["city"]
      }
    },
    "required": ["theme", "tags"]
  }', settings))
);
`,
    code: `// The type of "settings" comes from the JSON Schema of its constraint.
sql\`SELECT settings FROM person\`;

// A single key has a type too.
sql\`SELECT settings->'theme' AS theme, settings->'address' AS address FROM person\`;

// "city" is a string, not a number.
sql<{ city: number | null }>\`SELECT settings->'address'->>'city' AS city FROM person\`;
`,
  },
  {
    group: "SQL",
    name: "Aggregates and WITH",
    schema,
    code: `// count() is never null, and max() is null when no row matches.
sql\`SELECT count(*) AS people, max(joined_at) AS latest FROM person WHERE role = 'owner'\`;

// The types go through WITH, joins and window functions.
sql\`
  WITH ranked AS (
    SELECT name, team_id, row_number() OVER (PARTITION BY team_id ORDER BY joined_at) AS place
    FROM person
  )
  SELECT ranked.name, team.name AS team, ranked.place
  FROM ranked
  JOIN team ON team.id = ranked.team_id
\`;

// SafeQL knows that this "bio" can't be null.
sql\`SELECT bio FROM person WHERE bio IS NOT NULL\`;
`,
  },
  {
    group: "SQL",
    name: "Changes to rows",
    schema,
    code: `declare const name: string;
declare const role: "owner" | "admin";

sql\`INSERT INTO team (name) VALUES (\${name}) RETURNING id\`;

// "name" is NOT NULL and has no default.
sql\`INSERT INTO person (bio) VALUES ('Likes SQL')\`;

// The enum has no "admin".
sql\`UPDATE person SET role = \${role}\`;
`,
  },
  {
    group: "Libraries",
    name: "Postgres.js",
    schema,
    code: `import postgres from "postgres";

declare const withBio: boolean;
declare const teamId: number | undefined;

const sql = postgres();

// SafeQL checks the query with each part, and gives a type for each.
sql\`SELECT id \${withBio ? sql\`, bio\` : sql\`\`} FROM person\`;

// The mistake is only there when "teamId" is set.
sql<{ id: number }[]>\`
  SELECT id FROM person \${teamId ? sql\`WHERE team = \${teamId}\` : sql\`\`}
\`;

// "nam" isn't a column of the table.
sql\`INSERT INTO team \${sql({ nam: "Core" })}\`;
`,
  },
  {
    group: "Libraries",
    name: "Kysely",
    schema,
    code: `import { type Kysely, sql } from "kysely";

interface Database {
  person: { id: number; name: string; bio: string | null };
}

declare const db: Kysely<Database>;

// "bio" can be null.
await sql<{ id: number; bio: string }>\`SELECT id, bio FROM person\`.execute(db);

// Kysely can't check the SQL inside a builder. SafeQL does.
await db
  .selectFrom("person")
  .select(["id", sql<string>\`upper(nmae)\`.as("shout")])
  .execute();
`,
  },
  {
    group: "Libraries",
    name: "Slonik",
    schema,
    code: `import { sql } from "slonik";
import { z } from "zod";

// The Zod schema matches the query.
sql.type(z.object({ id: z.number(), name: z.string() }))\`SELECT id, name FROM person\`;

// "bio" can be null.
sql.type(z.object({ id: z.number(), bio: z.string().max(200) }))\`SELECT id, bio FROM person\`;

// SafeQL puts the fragment into the query before it checks it.
const owners = sql.fragment\`WHERE rol = 'owner'\`;
sql.type(z.object({ id: z.number() }))\`SELECT id FROM person \${owners}\`;
`,
  },
  {
    group: "Libraries",
    name: "TypeORM",
    schema,
    code: `import type { DataSource } from "typeorm";

declare const dataSource: DataSource;
declare const id: number;
declare const name: string;

// "bio" can be null.
await dataSource.query<{ id: number; bio: string }[]>("SELECT id, bio FROM person WHERE id = $1", [
  id,
]);

// "id" is a number, and "name" is a string.
await dataSource.query<{ id: number }[]>("SELECT id FROM person WHERE id = $1", [name]);

// The sql tag works too. An UPDATE also returns how many rows it changed.
await dataSource.sql\`UPDATE person SET name = \${name} WHERE id = \${id} RETURNING id\`;
`,
  },
  {
    group: "Libraries",
    name: "TypeORM query builder",
    schema,
    code: `import {
  Brackets,
  Column,
  DataSource,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from "typeorm";

@Entity()
export class Team {
  @PrimaryGeneratedColumn() id!: number;
  @Column() name!: string;
  @Column() slug!: string;
}

@Entity()
export class Person {
  @PrimaryGeneratedColumn() id!: number;
  @Column() name!: string;
  @ManyToOne(() => Team) @JoinColumn({ name: "team_id" }) team!: Team;
}

export const dataSource = new DataSource({ type: "postgres", entities: [Team, Person] });

// TypeORM builds the SQL, and SafeQL checks it.
export function findPeople(name: string) {
  return dataSource
    .getRepository(Person)
    .createQueryBuilder("person")
    .where("person.name = :name", { name })
    .andWhere("person.role = 'admin'")
    .getMany();
}

// SafeQL reads the conditions in brackets too.
export function searchPeople(text: string) {
  return dataSource
    .getRepository(Person)
    .createQueryBuilder("person")
    .where("person.team IS NOT NULL")
    .andWhere(
      new Brackets((qb) => {
        qb.where("person.name = :text", { text }).orWhere("person.nickname = :text", { text });
      }),
    )
    .getMany();
}

// The entity has a "slug" column, and the table doesn't.
export function findTeams() {
  return dataSource.getRepository(Team).createQueryBuilder("team").getMany();
}
`,
  },
];
