--# min_version 180000

--# setup

create table member (
  team_id int not null
);

--# when PostgreSQL 18 nulls every literal equal to a grouped one
--# then a literal equal to the grouped one is nullable
select 1 as kind, 1 + 1 as twice, 2 as other from member group by grouping sets ((1), ())
--> { kind: number | null; twice: number | null; other: number }

--# then an equal literal inside a JSON value is nullable
select 1 as kind, json_build_array(1) as list from member group by grouping sets ((1), ())
--> { kind: number | null; list: (number | null)[] }
