--# setup

create domain weight_kg as numeric(8, 3) check (value > 0);

create table team (
  id int primary key,
  code text not null
);

create table item (
  id int primary key,
  weight weight_kg
);

create function weight_diff(a weight_kg, b weight_kg) returns numeric
  language sql immutable
  as 'select abs(a - b)';

create operator <-> (
  leftarg = weight_kg,
  rightarg = weight_kg,
  function = weight_diff
);

create function code_eq(a text, b text) returns boolean
  language sql immutable
  as 'select lower(a) = lower(b)';

create operator === (
  leftarg = text,
  rightarg = text,
  function = code_eq
);

--# when a user-defined operator appears in an aggregate query
--# then max() over the <-> operator is nullable
select max(a.weight <-> b.weight) as widest_gap from item a cross join item b
--> { widest_gap: string | null }

--# then a <-> expression in GROUP BY is nullable
select i.weight <-> 1.000::weight_kg as distance, count(*) as n from item i group by 1
--> { distance: string | null; n: string }

--# then count() with === in FILTER is a non-null string
select count(*) filter (where w.code === 'main') as mains from team w
--> { mains: string }

--# then a === result read from a derived table is nullable
select d.same from (select a.code === b.code as same from team a join team b on b.id <> a.id) as d
--> { same: boolean | null }
--~ same is never null: code_eq() compares two not-null codes
