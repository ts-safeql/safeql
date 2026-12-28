--# setup

CREATE TABLE member (
  id int PRIMARY KEY,
  name text NOT NULL,
  email text
);

CREATE TABLE item (
  id int PRIMARY KEY,
  member_id int NOT NULL REFERENCES member (id),
  title text NOT NULL
);

CREATE VIEW member_card AS
SELECT id, jsonb_build_object('name', name) || jsonb_build_object('email', email) AS card FROM member;

INSERT INTO member VALUES (1, 'Ann', NULL), (2, 'Bob', 'bob@example.com');
INSERT INTO item VALUES (1, 1, 'Lamp');

--# when two objects of known shape are merged
--# then the result has the keys of both
SELECT to_jsonb(i) || jsonb_build_object('owner', (SELECT m.email FROM member m WHERE m.id = i.member_id)) AS item FROM item i
--> { item: { id: number; member_id: number; title: string; owner: string | null } }

--# then a repeated key has the value of the right side
SELECT jsonb_build_object('id', id, 'name', name) || jsonb_build_object('id', name) AS card FROM member
--> { card: { id: string; name: string } }

--# then a nested object is replaced, not merged
SELECT jsonb_build_object('a', jsonb_build_object('x', id)) || jsonb_build_object('a', jsonb_build_object('y', name)) AS doc FROM member
--> { doc: { a: { y: string } } }

--# then a merge in a view is typed the same
SELECT card || jsonb_build_object('id', id) AS card FROM member_card
--> { card: { name: string; email: string | null; id: number } }

--# when a missing row is replaced by an empty object
--# then the keys of the row are optional
SELECT m.id, coalesce(to_jsonb(i) - 'id', '{}') || jsonb_build_object('owner', m.name) AS item
FROM member m
LEFT JOIN item i ON i.member_id = m.id
--> { id: number; item: { member_id?: number; title?: string; owner: string } }

--# when two arrays of known shape are merged
--# then the elements are of both types
SELECT jsonb_build_array(id) || jsonb_build_array(email) AS list FROM member
--> { list: (number | string | null)[] }

--# when an object is merged with something else
--# then PostgreSQL makes an array, and the result is any
SELECT jsonb_build_object('id', id) || jsonb_build_array(name) AS list FROM member
--> { list: any }

--# when keys are removed from an object of known shape
--# then the result is typed without them
SELECT to_jsonb(i) - 'title' AS one, to_jsonb(i) - ARRAY['id', 'title'] AS list, to_jsonb(i) - '{id,title}'::text[] AS literal, to_jsonb(i) #- '{title}' AS path FROM item i
--> { one: { id: number; member_id: number }; list: { member_id: number }; literal: { member_id: number }; path: { id: number; member_id: number } }

--# then a row written as i.* is typed like i
SELECT to_jsonb(m.*) - 'id' AS member, to_jsonb(i.*) - 'title' AS item
FROM member m
LEFT JOIN item i ON i.member_id = m.id
--> { member: { name: string; email: string | null }; item: { id: number; member_id: number } | null }

--# then a name that is not a key changes nothing
SELECT jsonb_build_object('id', id) - '{id}' AS doc FROM item
--> { doc: { id: number } }

--# then a key read from a column leaves the result any
SELECT to_jsonb(i) - i.title AS doc FROM item i
--> { doc: any }

--# then a longer path leaves the result any
SELECT jsonb_build_object('a', to_jsonb(i)) #- '{a,title}' AS doc FROM item i
--> { doc: any }
