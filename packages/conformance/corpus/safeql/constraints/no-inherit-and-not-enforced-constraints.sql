--# min_version 180000

--# setup
create table item (
  id int primary key,
  plate text not null no inherit,
  owner_name text,
  constraint item_owner_named check (owner_name is not null) no inherit
);
create table item_child (
  axles int not null
) inherits (item);
insert into item_child (id, plate, owner_name, axles) values (1, null, null, 2);

create table team (
  id int primary key,
  motto text,
  constraint team_motto_set check (motto is not null) not enforced
);
insert into team values (1, null);

--# when a NOT NULL or CHECK on a parent is marked NO INHERIT
--# then the parent's columns are nullable, since a child's rows may hold NULL
select plate, owner_name from item
--> { plate: string | null; owner_name: string | null }

--# then the NOT NULL column of ONLY the parent is non-null
select plate from only item
--> { plate: string }

--# then the child's columns are nullable
select plate, owner_name, axles from item_child
--> { plate: string | null; owner_name: string | null; axles: number }

--# then an INSERT into the child returns both columns as nullable
insert into item_child (id, plate, owner_name, axles) values ($1, $2, $3, $4) returning plate, owner_name
--> { plate: string | null; owner_name: string | null }

--# when a CHECK is marked NOT ENFORCED
--# then the column it tests stays nullable
select motto from team
--> { motto: string | null }

--# then an INSERT of NULL returns motto as nullable
insert into team (id, motto) values (2, $1) returning motto
--> { motto: string | null }
