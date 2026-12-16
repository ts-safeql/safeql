--# setup
create table stock (id int primary key, total int);

create table disabled_stock (id int not null, total int);
create rule into_stock as on insert to disabled_stock
  do instead insert into stock values (new.id, 1) returning stock.id, stock.total;
alter table disabled_stock disable rule into_stock;

create table replica_stock (id int not null, total int);
create rule into_stock as on insert to replica_stock
  do instead insert into stock values (new.id, 1) returning stock.id, stock.total;
alter table replica_stock enable replica rule into_stock;

create table always_stock (id int not null, total int);
create rule into_stock as on insert to always_stock
  do instead insert into stock values (new.id, 1) returning stock.id, stock.total;
alter table always_stock enable always rule into_stock;

--# when a table has an INSTEAD rule that writes 1 into total
--# then a disabled rule leaves the table's own nullable total
insert into disabled_stock (id) values (1) returning id, total
--> { id: number; total: number | null }

--# then a rule for replicas only leaves the table's own nullable total
insert into replica_stock (id) values (2) returning id, total
--> { id: number; total: number | null }

--# then a rule that always runs returns the 1 it writes
insert into always_stock (id) values (3) returning id, total
--> { id: number; total: number }
