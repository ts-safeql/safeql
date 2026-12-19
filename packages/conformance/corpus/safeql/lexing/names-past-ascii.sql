--# setup
create table member (
  id int primary key,
  first_name text not null,
  nickname text
);

--# when a name holds letters past ASCII or a dollar sign
--# then a WHERE on a name with letters past ASCII narrows it to non-null
select d.größe from (select nickname as größe from member) as d where d.größe is not null
--> { 'größe': string }

--# then a WHERE on a name with a dollar sign narrows it to non-null
select d.nick$name from (select nickname as nick$name from member) as d where d.nick$name is not null
--> { 'nick$name': string }

--# then a name with a dollar sign is not a name and a parameter
select d.nick$1 from (select nickname as nick$1, first_name as nick from member) as d
--> { 'nick$1': string | null }

--# when a dollar-quote tag holds letters past ASCII
--# then the quoted texts are the CASE arms' literals
select case when id > 1 then $ü$it's here$ü$ else $ü$gone$ü$ end as note from member
--> { note: 'it\'s here' | 'gone' }

--# when a no-break space follows a name
--# then the no-break space is part of the name
select d.nick  from (select first_name as nick, nickname as nick  from member) as d
--> { 'nick ': string | null }

--# then a name without it is another column
select d.nick from (select first_name as nick, nickname as nick  from member) as d
--> { nick: string }
