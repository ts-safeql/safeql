--# setup

create table item (sku text not null);

--# when a query runs under EXPLAIN
--# then the text plan is a nullable QUERY PLAN string
explain select * from item where sku = 'A-1'
--> { 'QUERY PLAN': string | null }
--~ QUERY PLAN is never null: EXPLAIN prints no NULL plan line

--# when an EXPLAIN query takes a parameter
--# then the parameter binds and the plan is a nullable QUERY PLAN string
explain select * from item where sku = $1
--> { 'QUERY PLAN': string | null }
--~ QUERY PLAN is never null: EXPLAIN prints no NULL plan line
