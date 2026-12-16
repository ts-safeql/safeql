--# setup
CREATE TABLE member (
    id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
    first_name TEXT NOT NULL,
    last_name TEXT NOT NULL
);

CREATE TABLE team (
    id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
    name TEXT NOT NULL,
    labels JSONB NOT NULL DEFAULT '[]'
);

CREATE TABLE member_team (
    id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
    member_id INT NOT NULL REFERENCES member(id),
    team_id INT NOT NULL REFERENCES team(id)
);

--# when jsonb_agg() collects rows, columns and built objects
--# then a constant object comes back as a nullable array of that literal
SELECT jsonb_agg(jsonb_build_object('key', 'value'))
--> { jsonb_agg: { key: 'value' }[] | null }
--~ jsonb_agg is never null: a SELECT without FROM gives jsonb_agg() one row

--# then json_build_object() elements come back as typed objects
SELECT jsonb_agg(json_build_object('id', team.id)) FROM team
--> { jsonb_agg: { id: number }[] | null }

--# then rows, stars, columns and objects grouped over joins are non-null arrays
SELECT
      team.id,
      jsonb_agg(c) as jsonb_tbl,
      jsonb_agg(c.*) as jsonb_tbl_star,
      jsonb_agg(c.id) as jsonb_tbl_col,
      jsonb_agg(json_build_object('firstName', c.first_name)) as jsonb_object
    FROM team
      JOIN member_team ON team.id = member_team.team_id
      JOIN member c ON c.id = member_team.member_id
    GROUP BY team.id
--> { id: number; jsonb_tbl: { id: number; first_name: string; last_name: string }[]; jsonb_tbl_star: { id: number; first_name: string; last_name: string }[]; jsonb_tbl_col: number[]; jsonb_object: { firstName: string }[] }

--# then ->> values of jsonb_array_elements() are nullable leaves
SELECT jsonb_agg(jsonb_build_object('key', label->>'key', 'values', ARRAY[label->>'value'])) AS entries
FROM (SELECT jsonb_array_elements(t.labels) AS label FROM team t) labels
--> { entries: { key: string | null; values: (string | null)[] }[] | null }
