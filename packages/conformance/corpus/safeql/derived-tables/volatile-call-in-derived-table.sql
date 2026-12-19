--# setup
create sequence ticket_number;

create table member (
  id int primary key,
  handle text not null
);

--# when a derived table calls a volatile function
--# then nextval() read from the derived table is non-null
select d.ticket from (select nextval('ticket_number') as ticket) as d
--> { ticket: string }

--# then nextval() beside a table's columns is non-null
select d.id, d.ticket from (select id, nextval('ticket_number') as ticket from member) as d
--> { id: number; ticket: string }

--# then random() read from the derived table is non-null
select d.roll from (select random() as roll) as d
--> { roll: number }
