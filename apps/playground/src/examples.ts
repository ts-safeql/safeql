import type { PlaygroundFiles } from "./checker/checker";

export interface Example extends PlaygroundFiles {
  readonly name: string;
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
];
