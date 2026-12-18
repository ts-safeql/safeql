--# setup

CREATE TYPE item_status AS ENUM ('draft', 'published', 'archived');

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  member_id int NOT NULL,
  editor_id int,
  title text NOT NULL,
  status item_status NOT NULL DEFAULT 'draft',
  rating numeric(3, 1)
);

--# when a JSON array is built with jsonb_build_array() or json_build_array()
--# then mixed values come back as an array of the union of their types
SELECT jsonb_build_array(p.id, p.title, p.rating, p.status) AS tuple
FROM item p
--> { tuple: (number | string | 'draft' | 'published' | 'archived' | null)[] }

--# then an array built with no arguments comes back as an array of any
SELECT jsonb_build_array() AS empty_list, json_build_array() AS empty_json_list
--> { empty_list: any[]; empty_json_list: any[] }

--# when a JSON object is built with no arguments
--# then the object comes back as an empty object type
SELECT jsonb_build_object() AS empty_object, json_build_object() AS empty_json_object
--> { empty_object: { }; empty_json_object: { } }

--# when built arrays and objects are nested
--# then an array of two objects is typed as a union of both shapes
SELECT jsonb_build_array(
  jsonb_build_object('role', 'author', 'id', p.member_id),
  jsonb_build_object('role', 'editor', 'id', p.editor_id)
) AS roles
FROM item p
--> { roles: ({ role: 'author'; id: number } | { role: 'editor'; id: number | null })[] }

--# then json and jsonb builders nest into one object type
SELECT json_build_object('outer', jsonb_build_object('inner', json_build_array(p.id, p.title))) AS j
FROM item p
--> { j: { outer: { inner: (number | string)[] } } }
