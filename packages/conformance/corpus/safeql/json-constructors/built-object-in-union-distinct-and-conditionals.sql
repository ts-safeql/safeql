--# setup

CREATE TYPE item_status AS ENUM ('draft', 'published', 'archived');

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  member_id int NOT NULL,
  title text NOT NULL,
  status item_status NOT NULL DEFAULT 'draft',
  tags text[],
  published_at timestamptz
);

CREATE TABLE note (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  item_id int NOT NULL REFERENCES item (id)
);

CREATE TABLE item_list (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  title text NOT NULL
);

--# when built objects meet in a UNION
--# then arms with different keys come back as a union of both shapes
SELECT jsonb_build_object('kind', 'post', 'id', p.id) AS item
FROM item p
UNION ALL
SELECT jsonb_build_object('kind', 'comment', 'id', c.id, 'item', c.item_id)
FROM note c
--> { item: { kind: 'post'; id: number } | { kind: 'comment'; id: number; item: number } }

--# then a key from a UNION of literals is typed as both literals
SELECT jsonb_build_object('kind', u.kind, 'id', u.id) AS j
FROM (
  SELECT 'post' AS kind, p.id FROM item p
  UNION ALL
  SELECT 'comment', c.id FROM note c
) u
--> { j: { kind: 'post' | 'comment'; id: number } }

--# then arms with the same shape come back as one object type
SELECT jsonb_build_object('id', p.id, 'title', p.title) AS j FROM item p
UNION ALL
SELECT jsonb_build_object('id', s.id, 'title', s.title) FROM item_list s
--> { j: { id: number; title: string } }

--# when a built object goes through DISTINCT, CASE or nullif()
--# then DISTINCT objects are typed like the built object
SELECT DISTINCT jsonb_build_object('member', p.member_id, 'status', p.status) AS j
FROM item p
--> { j: { member: number; status: 'draft' | 'published' | 'archived' } }

--# then a CASE without ELSE makes the object nullable
SELECT p.id, CASE WHEN p.status = 'published' THEN jsonb_build_object('at', p.published_at) END AS publication
FROM item p
--> { id: number; publication: { at: string | null } | null }

--# then nullif() on a built object comes back as any
SELECT nullif(jsonb_build_object('tags', p.tags), '{"tags": null}') AS j
FROM item p
--> { j: any }
