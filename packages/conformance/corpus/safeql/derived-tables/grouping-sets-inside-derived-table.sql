--# setup
create type seniority as enum ('junior', 'mid', 'senior', 'principal');

create table team (
  id int primary key,
  name text not null
);

create table member (
  team_id int references team (id),
  level seniority not null
);

--# when a derived table groups by ROLLUP
--# then the level and count of a left joined ROLLUP are nullable
select d.name, r.level, r.n from team d left join (select team_id, level, count(*) as n from member group by rollup (team_id, level)) as r on r.team_id = d.id
--> { name: string; level: 'junior' | 'mid' | 'senior' | 'principal' | null; n: string | null }

--# then the grand total read in a scalar subquery is nullable
select (select n from (select level, count(*) as n from member group by rollup (level)) as r where r.level is null) as total
--> { total: string | null }
--~ total is never null: ROLLUP always gives the grand total row

--# then the ROLLUP key is nullable and the count is a string
select t.level, t.n from (select level, count(*) as n from member group by rollup (level)) as t
--> { level: 'junior' | 'mid' | 'senior' | 'principal' | null; n: string }

--# then the key under WHERE level IS NOT NULL is the non-null enum union
select t.level, t.n from (select level, count(*) as n from member group by rollup (level)) as t where t.level is not null
--> { level: 'junior' | 'mid' | 'senior' | 'principal'; n: string }
