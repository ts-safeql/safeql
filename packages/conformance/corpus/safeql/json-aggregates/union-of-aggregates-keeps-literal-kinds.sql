--# setup
CREATE TABLE team (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  name text NOT NULL
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  code text NOT NULL
);

--# when aggregates from two UNION ALL arms are combined
--# then the literal column comes back as both literals
SELECT 'department' AS kind, jsonb_agg(d.name) AS names FROM team d
UNION ALL
SELECT 'project', jsonb_agg(p.code) FROM item p
--> { kind: 'department' | 'project'; names: string[] | null }
