--# setup
create table team (
  id int primary key,
  name text not null,
  motto text
);

create table member (
  id int primary key,
  name text not null,
  nickname text,
  age int,
  team_id int,
  joined_at timestamptz,
  joined_time time,
  deleted_at timestamptz
);

insert into team values (1, 'core', null), (2, 'web', 'ship it');
insert into member values
  (1, 'Ann', null, null, 1, 'infinity', null, null),
  (2, 'Lee', 'lee', 40, 2, now(), null, null);

--# when UPDATE sets a nullable column to a non-null value
--# then it comes back as a Date, and a column left alone stays nullable
update member set deleted_at = now() where id = 1 returning deleted_at, nickname
--> { deleted_at: Date; nickname: string | null }

--# then a string literal gives the column's type, not the literal
update member set nickname = 'annie' where id = 1 returning nickname
--> { nickname: string }

--# then a value computed from a column the WHERE tests is non-null
update member set age = age + 1 where age is not null returning age
--> { age: number }

--# then the same value without the WHERE is nullable
update member set age = age + 1 returning age
--> { age: number | null }

--# then each column of a row-value assignment follows its own value
update member set (nickname, age) = (upper(name), length(nickname)) returning nickname, age
--> { nickname: string; age: number | null }

--# then a COALESCE of a parameter and a NOT NULL column is non-null
update member set nickname = coalesce($1, name) where id = $2 returning nickname
--> { nickname: string }

--# then a timestamp stored in a time column is nullable, as infinity becomes NULL
update member set joined_time = joined_at where joined_at is not null returning joined_time
--> { joined_time: string | null }

--# when UPDATE FROM sets a column from a joined table
--# then a value from a NOT NULL column is non-null
update member m set nickname = t.name from team t where t.id = m.team_id returning m.nickname
--> { nickname: string }

--# then a value from a nullable column is nullable
update member m set nickname = t.motto from team t where t.id = m.team_id returning m.nickname
--> { nickname: string | null }

--# when INSERT writes a non-null value into a nullable column
--# then the column is non-null
insert into member (id, name, nickname) values (3, 'Bo', 'bobby') returning nickname
--> { nickname: string }

--# then a NULL or DEFAULT in one of the rows keeps the column nullable
insert into member (id, name, nickname, age) values (3, 'Bo', 'bobby', default), (4, 'Al', null, 30)
returning nickname, age
--> { nickname: string | null; age: number | null }

--# then a SELECT gives each column the nullability of its source
insert into member (id, name, nickname, age, team_id)
select t.id + 1000, t.name, t.name, length(t.motto), t.id from team t
returning nickname, age, team_id
--> { nickname: string; age: number | null; team_id: number }

--# when a WITH query returns a column its statement writes
--# then the outer query reads it as non-null
with removed as (
  update member set deleted_at = now() where id = 1 returning id, deleted_at
), added as (
  insert into member (id, name, age) values (3, 'Bo', 30) returning id, age
)
select r.deleted_at, a.age from removed r cross join added a
--> { deleted_at: Date; age: number }
