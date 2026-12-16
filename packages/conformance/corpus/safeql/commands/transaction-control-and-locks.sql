--# setup

create table item (id serial primary key);

--# when a statement controls the transaction or takes a lock
--# then BEGIN has no result columns
begin
--> none
--~ not run: it controls the transaction

--# then COMMIT has no result columns
commit
--> none
--~ not run: it controls the transaction

--# then LOCK TABLE has no result columns
lock table item in share row exclusive mode
--> none

--# then SAVEPOINT has no result columns
savepoint before_import
--> none
--~ not run: it controls the transaction
