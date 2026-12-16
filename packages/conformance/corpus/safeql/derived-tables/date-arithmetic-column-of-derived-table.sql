--# setup
create type seniority as enum ('junior', 'mid', 'senior', 'principal');

create table member (
  id int primary key,
  level seniority not null,
  hired_on date not null,
  left_on date
);

--# when a derived table subtracts dates
--# then the day count comes back as a number
select d.id, d.days from (select id, coalesce(left_on, current_date) - hired_on as days from member) as d
--> { id: number; days: number }

--# then avg() of the day count per level comes back as a string
select d.level, avg(d.days) as avg_days from (select level, coalesce(left_on, current_date) - hired_on as days from member) as d group by d.level
--> { level: 'junior' | 'mid' | 'senior' | 'principal'; avg_days: string }
