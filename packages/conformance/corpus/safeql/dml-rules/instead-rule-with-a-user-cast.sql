--# setup
create function flag_to_bigint(boolean) returns bigint language sql as 'select null::bigint';
create cast (boolean as bigint) with function flag_to_bigint(boolean) as assignment;

create table stock (id int primary key, total bigint, amount int);

create table explicit_stock (id int not null, total bigint not null, amount int not null);
create rule into_stock as on insert to explicit_stock
  do instead insert into stock values (new.id, true::bigint, true::bigint)
  returning stock.id, stock.total, stock.amount;

create table assigned_stock (id int not null, total bigint not null, amount int not null);
create rule into_stock as on insert to assigned_stock
  do instead insert into stock values (new.id, true, 1)
  returning stock.id, stock.total, stock.amount;

create table passed_stock (id int not null, total bigint not null, amount int not null);
create rule into_stock as on insert to passed_stock
  do instead insert into stock values (new.id, 1, new.total)
  returning stock.id, stock.total, stock.amount;

--# when a rule writes a value through a user-defined cast that returns NULL
--# then a constant the rule casts itself is nullable
insert into explicit_stock values (1, 1, 1) returning id, total, amount
--> { id: number; total: string | null; amount: number | null }

--# then a constant PostgreSQL casts to the column's type is nullable
insert into assigned_stock values (2, 1, 1) returning id, total, amount
--> { id: number; total: string | null; amount: number }

--# then an inserted value cast before the rule sees it is nullable
insert into passed_stock values (3, true, 1) returning id, amount
--> { id: number; amount: number | null }

--# when an INSERT writes a value through that cast itself
--# then only the column written through that cast is nullable
insert into stock (id, total, amount) values (4, true, 1) returning total, amount
--> { total: string | null; amount: number }
