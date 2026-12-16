--# setup

create table member (
  team_id int not null,
  salary numeric not null
);

--# when GROUP BY names a target by its position
--# then a literal that ROLLUP groups is nullable
select 1 as kind from member group by rollup (1)
--> { kind: number | null }

--# then a literal that GROUPING SETS leave out of one set is nullable
select 1 as kind from member group by grouping sets ((1), ())
--> { kind: number | null }

--# then cast literals that CUBE groups are nullable
select 1::bigint as kind, 'a'::text as label from member group by cube (1, 2)
--> { kind: string | null; label: 'a' | null }

--# then COALESCE() and a boolean that a set leaves out are nullable
select coalesce(team_id, 0) as team, true as active from member group by grouping sets ((1), (2))
--> { team: number | null; active: boolean | null }

--# then an expression equal to the grouped one is nullable in another target
select team_id + 0 as team, (team_id + 0) * 2 as doubled from member group by grouping sets ((1), ())
--> { team: number | null; doubled: number | null }

--# then a literal that every set groups keeps its type
select 1 as kind, team_id from member group by 1, rollup (team_id)
--> { kind: number; team_id: number | null }

--# then count() and COALESCE(sum()) beside the position keep their types
select team_id, count(*) as n, coalesce(sum(salary), 0) as total from member group by rollup (1)
--> { team_id: number | null; n: string; total: string }

--# then a literal after a star is nullable
select *, 1 as kind from member group by team_id, salary, rollup (3)
--> { team_id: number | null; salary: string | null; kind: number | null }
--~ team_id is never null: every grouping set groups it
--~ salary is never null: every grouping set groups it

--# when GROUP BY names a target by its alias or repeats its expression
--# then a literal grouped by its alias is nullable
select 1 as kind from member group by grouping sets ((kind), ())
--> { kind: number | null }

--# then COALESCE() grouped by its own text is nullable
select coalesce(team_id, 0) as team from member group by grouping sets ((coalesce(team_id, 0)), ())
--> { team: number | null }

--# when a literal grouped by position is read from outside its query
--# then it is nullable through a derived table
select d.kind from (select 1 as kind from member group by rollup (1)) d
--> { kind: number | null }

--# then it is nullable through a UNION ALL arm
select 1 as kind from member group by rollup (1) union all select 2
--> { kind: number | null }
