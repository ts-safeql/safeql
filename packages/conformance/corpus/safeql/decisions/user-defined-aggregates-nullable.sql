-- The result of a user-defined aggregate is nullable.
--
-- SafeQL doesn't read the aggregate's state function, and a state function can return NULL even with an
-- initial value or STRICT. So even total_cents(), which starts at 0 and adds with coalesce, is nullable.

--# setup

create domain quantity as int not null check (value >= 0);

create table team (
  code text not null,
  region text
);

create table item (
  id int primary key,
  name text not null,
  unit_cost numeric(10, 2) not null
);

create table item_stock (
  team_id int not null,
  item_id int not null references item (id),
  on_hand quantity,
  reserved int
);

create function add_cents(acc bigint, next bigint) returns bigint
  language sql immutable
  as 'select acc + coalesce(next, 0)';

create aggregate total_cents (bigint) (
  sfunc = add_cents,
  stype = bigint,
  initcond = '0'
);

create function longer_text(a text, b text) returns text
  language sql immutable strict
  as 'select case when length(b) > length(a) then b else a end';

create aggregate longest (text) (
  sfunc = longer_text,
  stype = text
);

create function multiply_step(acc numeric, next numeric) returns numeric
  language sql immutable
  as 'select acc * next';

create aggregate multiply_all (numeric) (
  sfunc = multiply_step,
  stype = numeric
);

--# when a user-defined aggregate has an initial condition
--# then total_cents() without GROUP BY is nullable
select total_cents(s.reserved::bigint) as reserved from item_stock s
--> { reserved: string | null }
--~ reserved is never null: total_cents() starts at 0, and add_cents() never returns NULL

--# then total_cents() per group is nullable
select s.team_id, total_cents(s.on_hand::bigint) as units from item_stock s group by s.team_id
--> { team_id: number; units: string | null }
--~ units is never null: total_cents() starts at 0, and add_cents() never returns NULL

--# when a user-defined aggregate has no initial condition
--# then longest() without GROUP BY is nullable
select longest(name) as longest_name from item
--> { longest_name: string | null }

--# then longest() grouped by a nullable key is nullable
select w.region, longest(w.code) as code from team w group by w.region
--> { region: string | null; code: string | null }
--~ code is never null: code is not null, and each group has a row

--# then longest() with a strict state function over a join is nullable
select s.team_id, longest(i.name) as name from item_stock s join item i on i.id = s.item_id group by s.team_id
--> { team_id: number; name: string | null }
--~ name is never null: name is not null, and each group has a row

--# then multiply_all() with a non-strict state function is nullable
select s.team_id, multiply_all(i.unit_cost) as multiplied from item_stock s join item i on i.id = s.item_id group by s.team_id
--> { team_id: number; multiplied: string | null }

--# when a user-defined aggregate runs as a window function
--# then the running total_cents() is nullable
select team_id, item_id, total_cents(on_hand::bigint) over (partition by team_id order by item_id) as running from item_stock
--> { team_id: number; item_id: number; running: string | null }
--~ running is never null: total_cents() starts at 0, and add_cents() never returns NULL
