--# setup

create table member (
  nickname text
);

create table team (
  id int not null
);

--# when UPDATE FROM or DELETE USING returns a star
--# then UPDATE FROM returns the changed table's columns, then the source's
update member set nickname = null from team returning *
--> { nickname: string | null; id: number }

--# then DELETE USING returns the deleted table's columns, then the source's
delete from member using team returning *
--> { nickname: string | null; id: number }

--# then a source column named in RETURNING keeps its type beside an outer join
update member set nickname = null from team left join team other on other.id = team.id returning team.id
--> { id: number }
