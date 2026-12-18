--# setup
CREATE TABLE team (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  name text NOT NULL
);

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  manager_id int REFERENCES member (id),
  full_name text NOT NULL
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  team_id int NOT NULL REFERENCES team (id),
  code text NOT NULL,
  lead_id int REFERENCES member (id)
);

CREATE TABLE member_item (
  item_id int NOT NULL REFERENCES item (id),
  member_id int NOT NULL REFERENCES member (id),
  hours_per_week smallint NOT NULL,
  role text
);

--# when aggregates nest inside objects and subqueries
--# then a subquery object leaf and a jsonb_agg() leaf are nullable
SELECT
  p.code,
  jsonb_build_object(
    'lead', (SELECT jsonb_build_object('id', l.id, 'name', l.full_name) FROM member l WHERE l.id = p.lead_id),
    'team', (
      SELECT jsonb_agg(jsonb_build_object('name', e.full_name, 'hours', a.hours_per_week, 'role', a.role))
      FROM member_item a
      JOIN member e ON e.id = a.member_id
      WHERE a.item_id = p.id
    )
  ) AS staffing
FROM item p
--> { code: string; staffing: { lead: { id: number; name: string } | null; team: { name: string; hours: number; role: string | null }[] | null } }

--# then jsonb_build_array() of aggregate subqueries has nullable elements
SELECT jsonb_build_array(
  (SELECT jsonb_agg(d.name) FROM team d),
  (SELECT jsonb_agg(p.code) FROM item p)
) AS lists
--> { lists: (string[] | null)[] }

--# then three nested jsonb_agg() levels are nullable except the COALESCE one
SELECT jsonb_agg(
  jsonb_build_object(
    'team', d.name,
    'items', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'code', p.code,
        'members', (SELECT jsonb_agg(a.member_id) FROM member_item a WHERE a.item_id = p.id)
      )), '[]')
      FROM item p
      WHERE p.team_id = d.id
    )
  )
) AS tree
FROM team d
--> { tree: { team: string; items: { code: string; members: number[] | null }[] }[] | null }

--# then an aggregate from a joined derived table is a non-null array
SELECT e.full_name, peers.list
FROM member e
JOIN (
  SELECT x.manager_id, jsonb_agg(x.full_name) AS list
  FROM member x
  WHERE x.manager_id IS NOT NULL
  GROUP BY x.manager_id
) peers ON peers.manager_id = e.manager_id
--> { full_name: string; list: string[] }

--# then an EXISTS leaf is boolean and a DISTINCT aggregate leaf nullable
SELECT d.id, jsonb_build_object(
  'has_items', EXISTS (SELECT 1 FROM item p WHERE p.team_id = d.id),
  'leads', (SELECT jsonb_agg(DISTINCT p.lead_id) FROM item p WHERE p.team_id = d.id)
) AS j
FROM team d
--> { id: number; j: { has_items: boolean; leads: (number | null)[] | null } }
