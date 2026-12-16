--# setup

CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  nickname text,
  tags json,
  details jsonb
);

INSERT INTO member VALUES (-1, 'a', NULL, '[{"k": "x"}]', '[{"k": "x"}]'), (-2, 'b', NULL, NULL, NULL);

--# when a LATERAL subquery reads the elements of a coalesced outer json column
--# then ->> values inside json_agg(json_build_object(...)) are nullable strings
SELECT x.items FROM member m CROSS JOIN LATERAL (SELECT COALESCE(json_agg(json_build_object('k', e->>'k', 'v', e->'v')), '[]'::json) AS items FROM json_array_elements(COALESCE(m.tags, '[]'::json)) e) x
--> { items: { k: string | null; v: any }[] }

--# then a jsonb column coalesced with a jsonb default gives the same element type
SELECT x.items FROM member m CROSS JOIN LATERAL (SELECT jsonb_agg(jsonb_build_object('k', e->>'k')) AS items FROM jsonb_array_elements(COALESCE(m.details, '[]'::jsonb)) e) x
--> { items: { k: string | null }[] | null }

--# when a LATERAL subquery builds an object from coalesced or compared outer text
--# then COALESCE and GREATEST over text columns keep the text type
SELECT x.item FROM member m CROSS JOIN LATERAL (SELECT json_build_object('name', COALESCE(m.nickname, m.first_name) || '!', 'top', GREATEST(m.nickname, m.first_name) || '?') AS item) x
--> { item: { name: string; top: string } }
