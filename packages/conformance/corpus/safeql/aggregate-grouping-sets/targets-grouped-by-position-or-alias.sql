--# setup

create table member (
  team_id int not null,
  salary numeric not null
);

--# when GROUP BY names a target by its position
--# then a literal that GROUPING SETS leave out of one set is nullable
select 1 as kind from member group by grouping sets ((1), ())
--> { kind: number | null }

--# then a literal that every set groups keeps its type
select 1 as kind, team_id from member group by 1, rollup (team_id)
--> { kind: number; team_id: number | null }

--# when GROUP BY names a target by its alias or repeats its expression
--# then a literal grouped by its alias is nullable
select 1 as kind from member group by grouping sets ((kind), ())
--> { kind: number | null }

--# when a literal grouped by position is read from outside its query
--# then it is nullable through a UNION ALL arm
select 1 as kind from member group by rollup (1) union all select 2
--> { kind: number | null }
