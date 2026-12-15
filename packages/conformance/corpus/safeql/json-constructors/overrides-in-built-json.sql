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
