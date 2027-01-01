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

// No type yet. SafeQL shows the one to write.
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
];
