--# setup
CREATE TYPE member_state AS ENUM ('new', 'active');
CREATE DOMAIN score AS integer CHECK (VALUE >= 0);
CREATE TYPE place AS (city text, floor integer);
CREATE DOMAIN checked_place AS place CHECK ((VALUE).floor IS NULL OR (VALUE).floor > 0);
CREATE TYPE phone AS (digits text);

CREATE TABLE member (
  id integer PRIMARY KEY,
  legacy_code text,
  name text NOT NULL,
  state member_state NOT NULL,
  plan text NOT NULL CHECK (plan IN ('free', 'paid')),
  points score NOT NULL,
  visits bigint NOT NULL,
  balance numeric NOT NULL,
  joined_at timestamptz NOT NULL,
  home place,
  places place[] NOT NULL,
  tags text[] NOT NULL,
  settings jsonb NOT NULL
);

ALTER TABLE member DROP COLUMN legacy_code;

CREATE TABLE team (id integer PRIMARY KEY, name text NOT NULL);

CREATE FUNCTION list_members() RETURNS SETOF member
LANGUAGE plpgsql AS $$ BEGIN
  RETURN QUERY SELECT 1, 'Ada', 'new'::member_state, 'free', 5::score, 7::bigint, 1.5, now(),
    ROW('Rome', 2)::place, ARRAY[ROW('Oslo', 1)::place], ARRAY['a'], '{"theme": "dark"}'::jsonb;
  RETURN NEXT NULL;
END $$;

CREATE FUNCTION list_teams(p_id integer) RETURNS SETOF team
LANGUAGE plpgsql AS $$ BEGIN
  IF p_id = 1 THEN RETURN NEXT ROW(1, 'Core')::team; RETURN NEXT NULL; END IF;
END $$;

CREATE FUNCTION find_team() RETURNS team
LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$;

CREATE FUNCTION list_places() RETURNS SETOF place
LANGUAGE plpgsql AS $$ BEGIN RETURN NEXT ROW('Rome', 2)::place; RETURN NEXT NULL; END $$;

CREATE FUNCTION list_checked_places() RETURNS SETOF checked_place
LANGUAGE plpgsql AS $$ BEGIN RETURN NEXT ROW('Rome', 2)::checked_place; RETURN NEXT NULL; END $$;

CREATE FUNCTION list_phones() RETURNS SETOF phone
LANGUAGE plpgsql AS $$ BEGIN RETURN NEXT ROW('555')::phone; RETURN NEXT NULL; END $$;

CREATE FUNCTION read_teams() RETURNS SETOF team
LANGUAGE sql AS $$ SELECT 1, 'Core' $$;

INSERT INTO team VALUES (1, 'Core'), (2, 'Labs');

--# when a PL/pgSQL function returns rows of a table
--# then to_jsonb() of a row has each column's JSON type, nullable
SELECT to_jsonb(m) AS member FROM list_members() m
--> { member: { id: number | null; name: string | null; state: 'new' | 'active' | null; plan: string | null; points: number | null; visits: number | null; balance: number | null; joined_at: string | null; home: { city: string | null; floor: number | null } | null; places: { city: string | null; floor: number | null }[] | null; tags: string[] | null; settings: any } }

--# then the row's columns are nullable on their own too
SELECT m.* FROM list_members() m
--> { id: number | null; name: string | null; state: 'new' | 'active' | null; plan: string | null; points: number | null; visits: string | null; balance: string | null; joined_at: Date | null; home: string | null; places: string[] | null; tags: string[] | null; settings: any }

--# then row_to_json() and json_build_object() give the same fields
SELECT row_to_json(t) AS team, json_build_object('team', t) AS built FROM list_teams(1) t
--> { team: { id: number | null; name: string | null }; built: { team: { id: number | null; name: string | null } } }

--# then jsonb_agg() has an object per row, and is null without rows
SELECT team.id, (SELECT jsonb_agg(t) FROM list_teams(team.id) t) AS teams, (SELECT jsonb_agg(t) FILTER (WHERE t.id IS NOT NULL) FROM list_teams(team.id) t) AS known FROM team
--> { id: number; teams: { id: number | null; name: string | null }[] | null; known: { id: number; name: string | null }[] | null }

--# then WHERE removes the null of the field it checks
SELECT to_jsonb(t) AS team FROM list_teams(1) t WHERE t.name IS NOT NULL
--> { team: { id: number | null; name: string } }

--# then a single row that is NULL gives an object of nulls
SELECT to_jsonb(t) AS team FROM find_team() t
--> { team: { id: number | null; name: string | null } }

--# when the function is in a lateral join
--# then a missing row is null and a returned row has nullable fields
SELECT team.id, to_jsonb(t) AS found FROM team LEFT JOIN LATERAL list_teams(team.id) t ON true
--> { id: number; found: { id: number | null; name: string | null } | null }

--# when ROWS FROM lists the function beside another
--# then the JSON has the fields of both
SELECT to_jsonb(t) AS team FROM ROWS FROM (list_teams(1), generate_series(1, 3)) AS t (code, label, place)
--> { team: { code: number | null; label: string | null; place: number | null } }

--# when the function returns a composite type
--# then to_jsonb() of a row has the type's fields
SELECT to_jsonb(p) AS place FROM list_places() p
--> { place: { city: string | null; floor: number | null } }

--# then a domain over the composite type has the same fields
SELECT to_jsonb(p) AS place FROM list_checked_places() p
--> { place: { city: string | null; floor: number | null } }

--# then a type with one field is an object too, and text outside JSON
SELECT p, to_jsonb(p) AS phone, jsonb_agg(p) OVER () AS phones FROM list_phones() p
--> { p: string; phone: { digits: string | null }; phones: { digits: string | null }[] }

--# when the body of a SQL function proves its columns
--# then the JSON of its row stays non-null
SELECT to_jsonb(t) AS team FROM read_teams() t
--> { team: { id: number; name: string } }

--# when a function returns plain values
--# then x.* is the value, not an object, and can be null
SELECT to_jsonb(x.*) AS value, quote_literal(x.*) AS quoted FROM unnest(ARRAY['a', NULL]) AS x(name)
--> { value: any; quoted: string | null }
