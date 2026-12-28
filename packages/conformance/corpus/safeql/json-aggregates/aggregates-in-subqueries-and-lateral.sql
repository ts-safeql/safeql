--# setup
CREATE TYPE request_state AS ENUM ('cart', 'paid', 'shipped', 'cancelled');
CREATE DOMAIN sku AS text NOT NULL CHECK (VALUE ~ '^[A-Z]{3}-[0-9]+$');

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  email text NOT NULL
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  code sku
);

CREATE TABLE request (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  member_id int NOT NULL REFERENCES member (id),
  state request_state NOT NULL DEFAULT 'cart',
  placed_at timestamptz
);

CREATE TABLE request_item (
  request_id int NOT NULL REFERENCES request (id),
  item_id int NOT NULL REFERENCES item (id),
  quantity int NOT NULL
);

CREATE TABLE note (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  item_id int NOT NULL REFERENCES item (id),
  member_id int REFERENCES member (id),
  stars smallint NOT NULL CHECK (stars BETWEEN 1 AND 5),
  body text
);

--# when jsonb_agg() runs in a subquery or LATERAL join
--# then jsonb_agg() in a scalar subquery is a nullable array
SELECT
  c.id,
  (SELECT jsonb_agg(o.id ORDER BY o.placed_at) FROM request o WHERE o.member_id = c.id) AS request_ids
FROM member c
--> { id: number; request_ids: number[] | null }

--# then nested aggregates through a LEFT JOIN with COALESCE are non-null
SELECT c.id, c.email, coalesce(x.request, '[]') AS request
FROM member c
LEFT JOIN (
  SELECT o.member_id, jsonb_agg(jsonb_build_object('id', o.id, 'items', o.items)) AS request
  FROM (
    SELECT o.id, o.member_id, jsonb_agg(li.item_id) AS items
    FROM request o
    JOIN request_item li ON li.request_id = o.id
    GROUP BY o.id, o.member_id
  ) o
  GROUP BY o.member_id
) x ON x.member_id = c.id
--> { id: number; email: string; request: { id: number; items: number[] }[] }

--# then jsonb_agg() in CROSS JOIN LATERAL is a nullable array
SELECT o.id, items.list
FROM request o
CROSS JOIN LATERAL (
  SELECT jsonb_agg(jsonb_build_object('sku', p.code, 'qty', li.quantity)) AS list
  FROM request_item li
  JOIN item p ON p.id = li.item_id
  WHERE li.request_id = o.id
) items
--> { id: number; list: { sku: string | null; qty: number }[] | null }

--# then jsonb_agg() in LEFT JOIN LATERAL is a nullable array
SELECT c.id, last_note.j
FROM member c
LEFT JOIN LATERAL (
  SELECT jsonb_agg(r.stars) AS j
  FROM note r
  WHERE r.member_id = c.id
) last_note ON true
--> { id: number; j: number[] | null }

--# then jsonb_agg() of to_jsonb() minus a key has the other keys
SELECT
  p.id,
  (SELECT jsonb_agg(to_jsonb(r) - 'body') FROM note r WHERE r.item_id = p.id) AS notes
FROM item p
--> { id: number; notes: { id: number; item_id: number; member_id: number | null; stars: number }[] | null }

--# then jsonb_agg() of a scalar subquery has nullable elements
SELECT jsonb_agg((SELECT c.email FROM member c WHERE c.id = o.member_id)) AS emails
FROM request o
--> { emails: (string | null)[] | null }

--# then jsonb_agg() of aggregates from a derived table is a nested array
SELECT jsonb_agg(g.ids) AS groups
FROM (
  SELECT o.state, jsonb_agg(o.id) AS ids FROM request o GROUP BY o.state
) g
--> { groups: number[][] | null }
