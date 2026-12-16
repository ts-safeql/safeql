--# setup
create table team (
  id int primary key,
  name text not null,
  city text not null,
  stars smallint
);

create table item (
  id int primary key,
  team_id int not null references team (id),
  number text not null
);

create table member (
  id int primary key
);

create table request (
  item_id int not null references item (id),
  member_id int references member (id),
  check_in date not null
);

--# when a derived table has a scalar subquery column
--# then a scalar count() column comes back as a string
select d.id, d.requests from (select r.id, (select count(*) from request b where b.item_id = r.id) as requests from item r) as d
--> { id: number; requests: string }

--# then a scalar count() column of a left joined derived table is nullable
select * from team h left join (select r.team_id, (select count(*) from request b where b.item_id = r.id) as requests from item r) as d on d.team_id = h.id
--> { id: number; name: string; city: string; stars: number | null; team_id: number | null; requests: string | null }

--# then a count() correlated to a nullable derived column is a string
select d.number, (select count(*) from request b where b.item_id = d.item_id) as requests from (select r.id as item_id, r.number from team h left join item r on r.team_id = h.id) as d
--> { number: string | null; requests: string }

--# then the id comes back as a number under a filter on the scalar count
select d.id from (select g.id, (select count(*) from request b where b.member_id = g.id) as stays from member g) as d where d.stays = 0
--> { id: number }

--# then COALESCE of a scalar max() column comes back as a Date
select d.id, coalesce(d.last_stay, '1970-01-01'::date) as last_stay from (select g.id, (select max(b.check_in) from request b where b.member_id = g.id) as last_stay from member g) as d
--> { id: number; last_stay: Date }

--# then a scalar unnest() column is nullable
select d.id, d.first_word from (select h.id, (select w from unnest(string_to_array(h.name, ' ')) as w limit 1) as first_word from team h) as d
--> { id: number; first_word: string | null }

--# then a scalar count() over unnest() comes back as a string
select d.id, d.words from (select h.id, (select count(*) from unnest(string_to_array(h.name, ' '))) as words from team h) as d
--> { id: number; words: string }
