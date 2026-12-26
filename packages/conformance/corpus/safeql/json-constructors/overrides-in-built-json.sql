--# options {"overrides":{"types":{"member_code":"MemberCode","uuid":"Uuid","jsonb":"Json","date":"LocalDate","int8":"bigint"},"columns":{"member.team_id":"TeamId","member.settings":"Settings","member.tags":"Tag[]"}}}

--# setup
CREATE DOMAIN member_code AS text;

CREATE TABLE member (
  id int PRIMARY KEY,
  code member_code NOT NULL,
  key uuid NOT NULL,
  team_id int NOT NULL,
  settings jsonb NOT NULL,
  draft jsonb,
  extra jsonb NOT NULL,
  tags text[] NOT NULL,
  born date NOT NULL,
  visits bigint NOT NULL
);

CREATE FUNCTION list_members() RETURNS SETOF member
LANGUAGE plpgsql AS $$ BEGIN
  RETURN QUERY SELECT 1, 'a'::member_code, gen_random_uuid(), 2, '{}'::jsonb, '{}'::jsonb, '[]'::jsonb, ARRAY['b'], current_date, 3::bigint;
  RETURN NEXT NULL;
END $$;

--# when a built object holds columns that have overrides
--# then a column override types the leaf
SELECT jsonb_build_object('team_id', team_id, 'settings', settings) AS j FROM member
--> { j: { team_id: TeamId; settings: Settings } }

--# then a domain override and a type override type the leaf
SELECT jsonb_build_object('code', code, 'key', key, 'extra', extra) AS j FROM member
--> { j: { code: MemberCode; key: Uuid; extra: Json } }

--# then date and bigint leaves keep their JSON types
SELECT jsonb_build_object('born', born, 'visits', visits) AS j FROM member
--> { j: { born: string; visits: number } }

--# then a nullable column keeps null next to the type override
SELECT jsonb_build_object('draft', draft) AS j FROM member
--> { j: { draft: Json | null } }

--# then an array column override types the leaf
SELECT jsonb_build_object('tags', tags) AS j FROM member
--> { j: { tags: Tag[] } }

--# when built JSON reads a column through rows, aggregates and subqueries
--# then a whole row takes the column overrides
SELECT to_jsonb(m) AS j FROM member m
--> { j: { id: number; code: MemberCode; key: Uuid; team_id: TeamId; settings: Settings; draft: Json | null; extra: Json; tags: Tag[]; born: string; visits: number } }

--# then an aggregate of a column takes the column override
SELECT jsonb_agg(team_id) AS j FROM member
--> { j: TeamId[] | null }

--# then a column read through a subquery takes the column override
SELECT jsonb_build_object('team_id', d.team_id) AS j FROM (SELECT team_id FROM member) AS d
--> { j: { team_id: TeamId } }

--# then an expression over a column drops the column override
SELECT jsonb_build_object('coalesce', coalesce(team_id, 0), 'case', CASE WHEN id > 0 THEN team_id END, 'cast', team_id::int) AS j FROM member
--> { j: { coalesce: number; case: number | null; cast: number } }

--# when a built value mixes a column that has an override with other values
--# then an array of JSON columns takes the column override
SELECT jsonb_build_array(settings) AS j, jsonb_build_array(id) AS ids FROM member
--> { j: Settings[]; ids: number[] }

--# then a constant next to an overridden column keeps its own type
SELECT jsonb_build_array(team_id, 0) AS j FROM member
--> { j: (TeamId | number)[] }

--# then a constant in another arm of a union keeps its own type
SELECT jsonb_build_object('team_id', u.team_id) AS j FROM (SELECT team_id FROM member UNION ALL SELECT 0) AS u
--> { j: { team_id: TeamId | number } }

--# then a constant takes the type override of the results it is read with
SELECT jsonb_build_object('key', CASE WHEN id > 0 THEN key ELSE '00000000-0000-0000-0000-000000000000' END) AS j FROM member
--> { j: { key: Uuid } }

--# then a constant next to a domain is not a value of the domain
SELECT jsonb_build_object('codes', ARRAY[code, 'x']) AS j FROM member
--> { j: { codes: (MemberCode | 'x')[] } }

--# then a JSON column with a JSON default takes the type override
SELECT jsonb_build_object('draft', coalesce(draft, '{}')) AS j FROM member
--> { j: { draft: Json } }

--# when built JSON reads a row that a function returns
--# then its fields take the type overrides, not the table's column overrides
SELECT to_jsonb(m) AS j FROM list_members() m
--> { j: { id: number | null; code: MemberCode | null; key: Uuid | null; team_id: number | null; settings: Json | null; draft: Json | null; extra: Json | null; tags: string[] | null; born: string | null; visits: number | null } }
